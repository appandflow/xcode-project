import { XcodeProjectError } from "./error.js";
import { matchesGlob } from "./glob.js";
import type { PbxObject, ProjectGraph } from "./types.js";
import { object } from "./values.js";

const RESAVE =
  "Open the project in Xcode and save it, which rewrites project.xcproj in its canonical form, then retry.";

// apple/xcode-project-format reads project.xcproj as JSON5; Xcode writes JSON strings, trailing commas and comments.
function parse(source: string): unknown {
  const pieces: string[] = [];
  let comma = -1;
  let valueBeforeComma = false;
  const special = /["/,\]}]/g;
  let at = 0;
  while (at < source.length) {
    special.lastIndex = at;
    const match = special.exec(source);
    const end = match ? match.index : source.length;
    if (end > at) {
      const plain = source.slice(at, end);
      pieces.push(plain);
      const trimmed = plain.trimEnd();
      if (trimmed) {
        comma = -1;
        valueBeforeComma = !["{", "[", ":"].includes(trimmed.at(-1) ?? "");
      }
    }
    if (!match) break;
    const char = match[0];
    if (char === '"') {
      let close = end + 1;
      while (close < source.length && source[close] !== '"')
        close += source[close] === "\\" ? 2 : 1;
      pieces.push(source.slice(end, close + 1));
      comma = -1;
      valueBeforeComma = true;
      at = close + 1;
    } else if (source.startsWith("//", end)) {
      at = end + 2;
      while (
        at < source.length &&
        !/[\r\n\u2028\u2029]/.test(source.charAt(at))
      )
        at++;
      pieces.push(" ");
    } else if (source.startsWith("/*", end)) {
      const close = source.indexOf("*/", end + 2);
      if (close < 0) throw new SyntaxError("Unterminated comment");
      at = close + 2;
      pieces.push(" ");
    } else {
      if ((char === "]" || char === "}") && comma >= 0) pieces[comma] = "";
      pieces.push(char);
      comma = char === "," && valueBeforeComma ? pieces.length - 1 : -1;
      valueBeforeComma = char === "]" || char === "}";
      at = end + 1;
    }
  }
  return JSON.parse(pieces.join(""));
}

function list(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function text(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function raw(value: string): string {
  return value === "" || /^\s|\s$|^"/.test(value)
    ? JSON.stringify(value)
    : value;
}

function setting(value: unknown): unknown {
  if (typeof value === "string") return raw(value);
  return Array.isArray(value)
    ? value.map((entry) => (typeof entry === "string" ? raw(entry) : entry))
    : value;
}

const PATH_BASES: Record<string, string> = {
  PROJECT: "SOURCE_ROOT",
  PRODUCTS: "BUILT_PRODUCTS_DIR",
  SDK: "SDKROOT",
  DEVELOPER: "DEVELOPER_DIR",
};

function filePath(value: string): { sourceTree: string; path: string } {
  const [user, variable = "", userPath = ""] =
    /^<USER:((?:\\.|[^>\\])*)>(?:\/(.*))?$/s.exec(value) ?? [];
  if (user)
    return { sourceTree: variable.replace(/\\(.)/g, "$1"), path: userPath };
  const [base, name = "", basePath = ""] =
    /^<([A-Z]+)>(?:\/(.*))?$/s.exec(value) ?? [];
  if (base)
    return { sourceTree: PATH_BASES[name] ?? `<${name}>`, path: basePath };
  const path = value.replace(/\\([<\\])/g, "$1");
  return {
    sourceTree:
      path.startsWith("/") || path.startsWith("~") ? "<absolute>" : "<group>",
    path,
  };
}

const REFERENCE_KINDS: Record<string, string> = {
  "file-reference": "PBXFileReference",
  "reference-proxy": "PBXReferenceProxy",
  group: "PBXGroup",
  folder: "PBXFileSystemSynchronizedRootGroup",
  "variant-group": "PBXVariantGroup",
  "version-group": "XCVersionGroup",
};

const TARGET_KINDS: Record<string, string> = {
  native: "PBXNativeTarget",
  aggregate: "PBXAggregateTarget",
  "external-build-system": "PBXLegacyTarget",
};

function requirement(value: unknown): Record<string, string> | undefined {
  const version = object(value) ?? {};
  const specs: ReadonlyArray<readonly [string, string, string]> = [
    ["revision", "revision", "revision"],
    ["branch", "branch", "branch"],
    ["version", "exactVersion", "version"],
    ["up-to-next-minor-version", "upToNextMinorVersion", "minimumVersion"],
    ["up-to-next-major-version", "upToNextMajorVersion", "minimumVersion"],
  ];
  for (const [key, kind, field] of specs) {
    const entry = text(version[key]);
    if (entry !== null) return { kind, [field]: raw(entry) };
  }
  const [min, max] = text(version["version-range"])?.split("..<") ?? [
    text(version["version-range-min"]),
    text(version["version-range-max"]),
  ];
  if (min && max)
    return {
      kind: "versionRange",
      minimumVersion: raw(min),
      maximumVersion: raw(max),
    };
  return undefined;
}

function packageName(value: string): string {
  return (
    value
      .split(/[/:]/)
      .filter(Boolean)
      .at(-1)
      ?.replace(/\.git$/i, "")
      .toLowerCase() ?? ""
  );
}

export function parseXcproj(source: string, bundleName: string): ProjectGraph {
  let document: Record<string, unknown>;
  try {
    const parsed = object(parse(source));
    if (!parsed) throw new SyntaxError("The document is not an object");
    document = parsed;
  } catch (cause) {
    throw new XcodeProjectError(
      "invalid-project",
      `Cannot parse ${bundleName}/project.xcproj: ${cause instanceof Error ? cause.message : String(cause)}`,
      RESAVE,
      { cause },
    );
  }
  const capabilities = list(document["required-capabilities"]).map(String);
  if (capabilities.length)
    throw new XcodeProjectError(
      "unsupported",
      `${bundleName}/project.xcproj requires ${capabilities.join(", ")}, which this version does not read.`,
      "This version cannot read this project format. A newer version may support it.",
      { unsupported: true },
    );

  const reserved = new Set<string>();
  const pending: unknown[] = [document];
  while (pending.length) {
    const node = pending.pop();
    if (Array.isArray(node)) {
      for (const child of node) pending.push(child);
    } else {
      for (const [key, value] of Object.entries(object(node) ?? {})) {
        if (
          (key === "id" || key.endsWith("-debug-id")) &&
          typeof value === "string"
        )
          reserved.add(value);
        else if (
          key !== "build-settings" &&
          value !== null &&
          typeof value === "object"
        )
          pending.push(value);
      }
    }
  }
  const targetNodes = list(document.targets).map(
    (entry) => object(entry) ?? {},
  );
  const targetIds = new Set(
    targetNodes
      .map((target) => text(target.id))
      .filter((id): id is string => Boolean(id)),
  );
  const objects = new Map<string, PbxObject>();
  let next = 0;
  const syntheticId = (): string => {
    let id: string;
    do id = `xcproj:${next++}`;
    while (reserved.has(id));
    return id;
  };
  const add = (
    entry: PbxObject,
    preferred?: unknown,
    isTarget = false,
  ): string => {
    const id = text(preferred);
    const key =
      id && !objects.has(id) && (isTarget || !targetIds.has(id))
        ? id
        : syntheticId();
    objects.set(key, entry);
    return key;
  };

  const tree = new Map<
    string,
    { name: string; children: string[]; parent: string | null }
  >();
  const fileIds = new Map<string, string>();
  const reference = (node: Record<string, unknown>, parent: string): string => {
    const kind = text(node.kind) ?? "file-reference";
    const location = filePath(text(node.path) ?? "");
    const type = text(node.type);
    const name = text(node.name);
    const mappedKind = Object.hasOwn(REFERENCE_KINDS, kind)
      ? REFERENCE_KINDS[kind]
      : undefined;
    const entry: PbxObject = {
      isa: mappedKind ?? kind,
      sourceTree: raw(location.sourceTree),
      ...(location.path ? { path: raw(location.path) } : {}),
      ...(name === null ? {} : { name: raw(name) }),
      ...(type ? { explicitFileType: raw(type) } : {}),
    };
    const id = add(entry, node.id);
    const originalId = text(node.id);
    if (originalId && !fileIds.has(originalId)) fileIds.set(originalId, id);
    const children = list(node.children).map((child) =>
      reference(object(child) ?? {}, id),
    );
    if (children.length) entry.children = children;
    tree.set(id, {
      name: name ?? location.path.split("/").filter(Boolean).at(-1) ?? "",
      children,
      parent,
    });
    return id;
  };
  // RemoteTargetProduct in apple/xcode-project-format; product-id belongs to the container item proxy, not the reference.
  const importedProduct = (node: Record<string, unknown>): void => {
    const name = text(node.name);
    const path = text(node.path) ?? name;
    const type = text(node.type);
    const entry: PbxObject = {
      isa: "PBXReferenceProxy",
      sourceTree: "BUILT_PRODUCTS_DIR",
      ...(path ? { path: raw(path) } : {}),
      ...(name === null ? {} : { name: raw(name) }),
      ...(type ? { fileType: raw(type) } : {}),
    };
    add(entry);
  };
  const mainGroup: PbxObject = { isa: "PBXGroup", sourceTree: "<group>" };
  const mainGroupId = add(mainGroup, document["root-group-debug-id"]);
  let topLevel: string[];
  try {
    topLevel = list(document.files).map((node) =>
      reference(object(node) ?? {}, mainGroupId),
    );
    for (const node of list(document["imported-products"]))
      importedProduct(object(node) ?? {});
  } catch (cause) {
    if (cause instanceof RangeError)
      throw new XcodeProjectError(
        "invalid-project",
        `Cannot parse ${bundleName}/project.xcproj: nesting is too deep.`,
        RESAVE,
        { cause },
      );
    throw cause;
  }
  mainGroup.children = topLevel;
  tree.set(mainGroupId, { name: "", children: topLevel, parent: null });

  const namePath = (value: unknown): string | null => {
    if (typeof value === "string" && value.startsWith("id:"))
      return fileIds.get(value.slice(3)) ?? null;
    const components =
      typeof value === "string" ? value.split("/") : list(value);
    let at = mainGroupId;
    for (const component of components) {
      if (component === ".") continue;
      if (component === "..") {
        const parent = tree.get(at)?.parent;
        if (!parent) return null;
        at = parent;
        continue;
      }
      const name = text(component) ?? text(object(component)?.name);
      if (name === null) return null;
      const [match, ...others] = (tree.get(at)?.children ?? []).filter(
        (child) => tree.get(child)?.name === name,
      );
      if (!match || others.length) return null;
      at = match;
    }
    return at === mainGroupId ? null : at;
  };

  const configurationFile = (value: unknown): Record<string, string> => {
    if (value === undefined || value === null) return {};
    const anchored = object(value);
    if (!anchored || !("anchor" in anchored)) {
      const ref = namePath(value);
      return ref ? { baseConfigurationReference: raw(ref) } : {};
    }
    const anchor = namePath(anchored.anchor);
    if (anchor === null || !objects.has(anchor)) return {};
    const relative = anchored["relative-path"];
    if (relative === undefined || relative === null || relative === "")
      return { baseConfigurationReferenceAnchor: raw(anchor) };
    if (typeof relative === "string")
      return {
        baseConfigurationReferenceAnchor: raw(anchor),
        baseConfigurationReferenceRelativePath: raw(relative),
      };
    if (!Array.isArray(relative)) return {};
    if (relative.length === 0)
      return { baseConfigurationReferenceAnchor: raw(anchor) };
    const parts = relative.map(
      (component) => text(component) ?? text(object(component)?.name),
    );
    if (parts.some((component) => component === null)) return {};
    return {
      baseConfigurationReferenceAnchor: raw(anchor),
      baseConfigurationReferenceRelativePath: raw(parts.join("/")),
    };
  };

  const configurationEntries = (
    value: unknown,
  ): Map<string, Record<string, unknown> | null> =>
    new Map(
      list(value).flatMap((entry) => {
        const config = object(entry);
        const name = text(entry) ?? text(config?.name);
        return name === null ? [] : ([[name, config]] as const);
      }),
    );
  const configs = configurationEntries(document.configurations);
  const configurationList = (
    owner: Record<string, unknown>,
    files: Map<string, Record<string, unknown> | null>,
  ): string => {
    const byName = new Map<string, Record<string, unknown>>(
      [...configs.keys()].map((name) => [
        name,
        Object.create(null) as Record<string, unknown>,
      ]),
    );
    const assignments = Object.entries(
      object(owner["build-settings"]) ?? {},
    ).map(([key, value]) => {
      const start = key.indexOf("[config=");
      const close = start < 0 ? -1 : key.indexOf("]", start + 8);
      const pattern = close < 0 ? undefined : key.slice(start + 8, close);
      const name = close < 0 ? key : key.slice(0, start) + key.slice(close + 1);
      return {
        name: raw(name),
        value: setting(value),
        pattern,
        rank: pattern === undefined ? 2 : Number(/[*?]/.test(pattern)),
      };
    });
    // xcodebuild 27.1 gives unconditional settings priority over wildcards, and wildcards over exact config names.
    assignments.sort((a, b) => a.rank - b.rank);
    for (const { name, value, pattern } of assignments) {
      for (const [config, settings] of byName) {
        if (pattern === undefined || matchesGlob(pattern, config))
          settings[name] = value;
      }
    }
    const defaultName = text(document["default-configuration"]);
    return add(
      {
        isa: "XCConfigurationList",
        buildConfigurations: [...byName].map(([name, buildSettings]) => {
          const config = files.get(name);
          return add(
            {
              isa: "XCBuildConfiguration",
              name: raw(name),
              buildSettings,
              ...configurationFile(config?.file),
            },
            config?.id,
          );
        }),
        ...(defaultName === null
          ? {}
          : { defaultConfigurationName: raw(defaultName) }),
      },
      owner["configuration-list-debug-id"],
    );
  };

  const packagesByName = new Map<string, string | null>();
  const packageReferences = list(document.packages).map((value) => {
    const entry = object(value) ?? {};
    const local = entry.kind === "local";
    const location = text(local ? entry.path : entry.repository) ?? "";
    const constraint = local ? undefined : requirement(entry.version);
    const id = add(
      local
        ? { isa: "XCLocalSwiftPackageReference", relativePath: raw(location) }
        : {
            isa: "XCRemoteSwiftPackageReference",
            repositoryURL: raw(location),
            ...(constraint ? { requirement: constraint } : {}),
          },
      entry.id,
    );
    const name = packageName(location);
    packagesByName.set(name, packagesByName.has(name) ? null : id);
    return id;
  });

  const addPackageProduct = (record: Record<string, unknown>): string => {
    const product = object(record.product) ?? record;
    const baseName = text(product["product-name"]) ?? text(record.product);
    const productType =
      text(product["product-type"]) ?? text(record["product-type"]);
    const productName =
      baseName !== null && productType === "build-tool-plugin"
        ? `plugin:${baseName}`
        : baseName;
    const packageIdentity = text(product.package);
    const packageId = packageIdentity
      ? packagesByName.get(packageIdentity.toLowerCase())
      : null;
    return add(
      {
        isa: "XCSwiftPackageProductDependency",
        ...(productName === null ? {} : { productName: raw(productName) }),
        ...(packageId ? { package: packageId } : {}),
      },
      record.id ?? product.id,
    );
  };

  const targets = targetNodes.map((target) => {
    const kind = text(target.kind) ?? "native";
    const productType = text(target["product-type"])
      ? `com.apple.product-type.${target["product-type"]}`
      : text(target["full-product-type"]);
    const configuration = configurationList(
      target,
      configurationEntries(target["specialized-configurations"]),
    );
    const product = namePath(target.product);
    const packageProducts = [
      ...list(target["package-product-members"]).map((value) =>
        addPackageProduct(object(value) ?? {}),
      ),
      ...list(target.dependencies).flatMap((value) => {
        const dependency = object(value);
        return dependency?.kind === "package"
          ? [addPackageProduct(dependency)]
          : [];
      }),
    ];
    const mappedKind = Object.hasOwn(TARGET_KINDS, kind)
      ? TARGET_KINDS[kind]
      : undefined;
    return add(
      {
        isa: mappedKind ?? kind,
        name: raw(text(target.name) ?? ""),
        ...(productType ? { productType: raw(productType) } : {}),
        ...(product ? { productReference: product } : {}),
        buildConfigurationList: configuration,
        ...(packageProducts.length
          ? { packageProductDependencies: packageProducts }
          : {}),
      },
      target.id,
      true,
    );
  });

  const root: PbxObject = {
    isa: "PBXProject",
    mainGroup: mainGroupId,
    buildConfigurationList: configurationList(document, configs),
    targets,
    ...(packageReferences.length ? { packageReferences } : {}),
  };
  add(root, document.id);
  return { root, objects };
}
