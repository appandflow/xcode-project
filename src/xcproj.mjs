import { XcodeProjectError } from "./error.mjs";
import { matchesGlob } from "./glob.mjs";
import { object } from "./values.mjs";

/** @typedef {import("../index.mjs").PbxObject} PbxObject */

const RESAVE =
  "Open the project in Xcode and save it, which rewrites project.xcproj in its canonical form, then retry.";

// apple/xcode-project-format reads project.xcproj as JSON5; Xcode writes JSON strings, trailing commas and comments.
/** @param {string} source */
function parse(source) {
  const pieces = [];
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
      while (at < source.length && !/[\r\n\u2028\u2029]/.test(source[at])) at++;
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

/** @param {unknown} value
 * @returns {unknown[]}
 */
function list(value) {
  return Array.isArray(value) ? value : [];
}

/** @param {unknown} value */
function text(value) {
  return typeof value === "string" ? value : null;
}

/** @param {string} value */
function raw(value) {
  return value === "" || /^\s|\s$|^"/.test(value)
    ? JSON.stringify(value)
    : value;
}

/** @param {unknown} value */
function setting(value) {
  if (typeof value === "string") return raw(value);
  return Array.isArray(value)
    ? value.map((entry) => (typeof entry === "string" ? raw(entry) : entry))
    : value;
}

/** @type {Record<string, string>} */
const PATH_BASES = {
  PROJECT: "SOURCE_ROOT",
  PRODUCTS: "BUILT_PRODUCTS_DIR",
  SDK: "SDKROOT",
  DEVELOPER: "DEVELOPER_DIR",
};

/** @param {string} value */
function filePath(value) {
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

/** @type {Record<string, string>} */
const REFERENCE_KINDS = {
  "file-reference": "PBXFileReference",
  "reference-proxy": "PBXReferenceProxy",
  group: "PBXGroup",
  folder: "PBXFileSystemSynchronizedRootGroup",
  "variant-group": "PBXVariantGroup",
  "version-group": "XCVersionGroup",
};

/** @type {Record<string, string>} */
const TARGET_KINDS = {
  native: "PBXNativeTarget",
  aggregate: "PBXAggregateTarget",
  "external-build-system": "PBXLegacyTarget",
};

/** @param {unknown} value */
function requirement(value) {
  const version = object(value) ?? {};
  for (const [key, kind, field] of [
    ["revision", "revision", "revision"],
    ["branch", "branch", "branch"],
    ["version", "exactVersion", "version"],
    ["up-to-next-minor-version", "upToNextMinorVersion", "minimumVersion"],
    ["up-to-next-major-version", "upToNextMajorVersion", "minimumVersion"],
  ]) {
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
}

/** @param {string} value */
function packageName(value) {
  return (
    value
      .split(/[/:]/)
      .filter(Boolean)
      .at(-1)
      ?.replace(/\.git$/i, "")
      .toLowerCase() ?? ""
  );
}

/**
 * @param {string} source
 * @param {string} bundleName
 * @returns {import("../index.mjs").ProjectGraph}
 */
export function parseXcproj(source, bundleName) {
  /** @type {Record<string, unknown>} */
  let document;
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

  const reserved = new Set();
  const pending = [/** @type {unknown} */ (document)];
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
    targetNodes.map((target) => text(target.id)).filter(Boolean),
  );
  /** @type {Map<string, PbxObject>} */
  const objects = new Map();
  let next = 0;
  const syntheticId = () => {
    let id;
    do id = `xcproj:${next++}`;
    while (reserved.has(id));
    return id;
  };
  const unresolved = reserved.has("xcproj:unresolved")
    ? syntheticId()
    : "xcproj:unresolved";
  /**
   * @param {PbxObject} entry
   * @param {unknown} [preferred]
   * @param {boolean} [isTarget]
   */
  const add = (entry, preferred, isTarget = false) => {
    const id = text(preferred);
    const key =
      id && !objects.has(id) && (isTarget || !targetIds.has(id))
        ? id
        : syntheticId();
    objects.set(key, entry);
    return key;
  };

  /** @type {Map<string, {name: string, children: string[], parent: string | null}>} */
  const tree = new Map();
  /** @type {Map<string, string>} */
  const fileIds = new Map();
  /**
   * @param {Record<string, unknown>} node
   * @param {string} parent
   */
  const reference = (node, parent) => {
    const kind = text(node.kind) ?? "file-reference";
    const location = filePath(text(node.path) ?? "");
    const type = text(node.type);
    const name = text(node.name);
    /** @type {PbxObject} */
    const entry = {
      isa: Object.hasOwn(REFERENCE_KINDS, kind) ? REFERENCE_KINDS[kind] : kind,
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
  /** @param {Record<string, unknown>} node */
  const importedProduct = (node) => {
    const nested = Array.isArray(node.products)
      ? node.products
      : Array.isArray(node.children)
        ? node.children
        : null;
    if (nested) {
      for (const child of nested) importedProduct(object(child) ?? {});
      return;
    }
    const rawPath = text(node.path);
    const productPath = rawPath ?? text(node.product);
    const location =
      productPath !== null
        ? rawPath !== null || productPath.startsWith("<")
          ? filePath(productPath)
          : { sourceTree: "BUILT_PRODUCTS_DIR", path: productPath }
        : null;
    const name = text(node.name);
    const type = text(node.type) ?? text(node["file-type"]);
    /** @type {PbxObject} */
    const entry = {
      isa: "PBXReferenceProxy",
      sourceTree: raw(location ? location.sourceTree : "BUILT_PRODUCTS_DIR"),
      ...(location?.path ? { path: raw(location.path) } : {}),
      ...(name === null ? {} : { name: raw(name) }),
      ...(type ? { fileType: raw(type) } : {}),
    };
    const id = add(entry, node.id);
    const originalId = text(node.id);
    if (originalId && !fileIds.has(originalId)) fileIds.set(originalId, id);
  };
  /** @type {PbxObject} */
  const mainGroup = { isa: "PBXGroup", sourceTree: "<group>" };
  const mainGroupId = add(mainGroup, document["root-group-debug-id"]);
  /** @type {string[]} */
  let topLevel;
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

  /** @param {unknown} value */
  const namePath = (value) => {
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

  /** @param {unknown} value */
  const configurationFile = (value) => {
    if (value === undefined || value === null) return undefined;
    const anchored = object(value);
    if (!anchored || !("anchor" in anchored))
      return namePath(value) ?? unresolved;
    const anchor = namePath(anchored.anchor);
    const folder = anchor === null ? undefined : objects.get(anchor);
    if (!folder) return unresolved;
    const relative = anchored["relative-path"];
    if (relative === undefined || relative === null || relative === "")
      return anchor;
    const path = (
      typeof relative === "string" ? relative.split("/") : list(relative)
    ).map((component) => text(component) ?? text(object(component)?.name));
    if (path.length === 0) return anchor;
    if (path.some((component) => component === null)) return unresolved;
    const id = add({
      isa: "PBXFileReference",
      sourceTree: "<group>",
      path: raw(path.join("/")),
    });
    folder.children = [...list(folder.children), id];
    return id;
  };

  /** @param {unknown} value */
  const configurationEntries = (value) =>
    new Map(
      list(value).flatMap((entry) => {
        const config = object(entry);
        const name = text(entry) ?? text(config?.name);
        return name === null ? [] : [/** @type {const} */ ([name, config])];
      }),
    );
  const configs = configurationEntries(document.configurations);
  /**
   * @param {Record<string, unknown>} owner
   * @param {ReturnType<typeof configurationEntries>} files
   */
  const configurationList = (owner, files) => {
    const byName = new Map(
      [...configs.keys()].map((name) => [
        name,
        /** @type {Record<string, unknown>} */ (Object.create(null)),
      ]),
    );
    const assignments = Object.entries(
      object(owner["build-settings"]) ?? {},
    ).map(([key, value]) => {
      const condition = /\[config=([^\]]*)\]/.exec(key);
      const pattern = condition?.[1];
      return {
        name: condition ? raw(key.replace(condition[0], "")) : raw(key),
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
          const base = configurationFile(config?.file);
          return add(
            {
              isa: "XCBuildConfiguration",
              name: raw(name),
              buildSettings,
              ...(base ? { baseConfigurationReference: base } : {}),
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

  /** @type {Map<string, string | null>} */
  const packagesByName = new Map();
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

  /** @param {Record<string, unknown>} record */
  const addPackageProduct = (record) => {
    const product = object(record.product) ?? record;
    const productName = text(product["product-name"]) ?? text(record.product);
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
    return add(
      {
        isa: Object.hasOwn(TARGET_KINDS, kind) ? TARGET_KINDS[kind] : kind,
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

  /** @type {PbxObject} */
  const root = {
    isa: "PBXProject",
    mainGroup: mainGroupId,
    buildConfigurationList: configurationList(document, configs),
    targets,
    ...(packageReferences.length ? { packageReferences } : {}),
  };
  add(root, document.id);
  return { root, objects };
}
