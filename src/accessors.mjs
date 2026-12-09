import { posix } from "node:path";
import { object, pbxReferences, pbxString } from "./values.mjs";

/** @typedef {import("../index.mjs").PbxObject} PbxObject */
/** @typedef {import("../index.mjs").ProjectGraph} ProjectGraph */
/** @typedef {import("../index.mjs").ConfigurationOwner} ConfigurationOwner */

/** @param {Map<string, PbxObject>} objects */
function lookup(objects) {
  /** @type {Map<string, PbxObject> | undefined} */
  let decoded;
  /** @param {string | null | undefined} id */
  return (id) => {
    if (id == null) return undefined;
    const direct = objects.get(id);
    if (direct) return direct;
    if (!decoded) {
      decoded = new Map();
      for (const [key, entry] of objects) {
        const name = pbxString(key);
        if (name !== null && !decoded.has(name)) decoded.set(name, entry);
      }
    }
    return decoded.get(pbxString(id) ?? id);
  };
}

/** @param {ProjectGraph} project */
function anchoredConfigurations(project) {
  /** @type {Array<[string, string]>} */
  const found = [];
  for (const [key, entry] of project.objects) {
    if (pbxString(entry.isa) !== "XCBuildConfiguration") continue;
    if (pbxString(entry.baseConfigurationReference) !== null) continue;
    const anchor = pbxString(entry.baseConfigurationReferenceAnchor);
    const relativePath = pbxString(
      entry.baseConfigurationReferenceRelativePath,
    );
    if (anchor === null || !relativePath) continue;
    found.push([pbxString(key) ?? key, relativePath]);
  }
  /** @type {Map<string, import("../index.mjs").FileReference>} */
  const byConfig = new Map();
  if (!found.length) return byConfig;
  const used = new Set();
  for (const key of project.objects.keys()) {
    used.add(key);
    const decoded = pbxString(key);
    if (decoded !== null) used.add(decoded);
  }
  let next = 0;
  for (const [configId, relativePath] of found) {
    let id;
    do id = `pbxproj:base-configuration:${next++}`;
    while (used.has(id));
    used.add(id);
    byConfig.set(configId, {
      id,
      name: posix.basename(relativePath),
      path: relativePath,
      sourceTree: "<group>",
    });
  }
  return byConfig;
}

/**
 * @param {ProjectGraph} project
 * @returns {import("../index.mjs").Target[]}
 */
export function targets(project) {
  const get = lookup(project.objects);
  return pbxReferences(project.root.targets).flatMap((id) => {
    const entry = get(id);
    const isa = pbxString(entry?.isa);
    if (
      isa !== "PBXNativeTarget" &&
      isa !== "PBXAggregateTarget" &&
      isa !== "PBXLegacyTarget"
    )
      return [];
    return [
      {
        id,
        isa,
        name: pbxString(entry?.name),
        productType: pbxString(entry?.productType),
        packageProductDependencies: pbxReferences(
          entry?.packageProductDependencies,
        ),
      },
    ];
  });
}

/**
 * @param {ProjectGraph} project
 * @param {ConfigurationOwner} owner
 * @returns {import("../index.mjs").BuildConfiguration[]}
 */
export function buildConfigurations(project, owner) {
  const get = lookup(project.objects);
  const entry =
    typeof owner === "string"
      ? get(owner)
      : "buildConfigurationList" in owner
        ? owner
        : typeof owner.id === "string"
          ? get(owner.id)
          : undefined;
  const list = get(pbxString(entry?.buildConfigurationList));
  const anchored = anchoredConfigurations(project);
  return pbxReferences(list?.buildConfigurations).flatMap((id) => {
    const configuration = get(id);
    if (!configuration) return [];
    return [
      {
        id,
        name: pbxString(configuration.name),
        settings: object(configuration.buildSettings) ?? {},
        baseConfigurationReference:
          pbxString(configuration.baseConfigurationReference) ??
          anchored.get(id)?.id ??
          pbxString(configuration.baseConfigurationReferenceAnchor),
      },
    ];
  });
}

/**
 * @param {ProjectGraph} project
 * @param {ConfigurationOwner} target
 * @param {string} configuration
 * @returns {import("../index.mjs").BuildSettings}
 */
export function buildSettings(project, target, configuration) {
  const projectSettings = buildConfigurations(project, project.root).find(
    ({ name }) => name === configuration,
  )?.settings;
  const targetSettings = buildConfigurations(project, target).find(
    ({ name }) => name === configuration,
  )?.settings;
  /** @type {import("../index.mjs").BuildSettings} */
  const merged = Object.create(null);
  for (const source of [projectSettings, targetSettings]) {
    if (!source) continue;
    for (const [key, value] of Object.entries(source))
      merged[pbxString(key) ?? key] = value;
  }
  return merged;
}

/**
 * @param {ProjectGraph} project
 * @returns {import("../index.mjs").SwiftPackage[]}
 */
export function swiftPackages(project) {
  const get = lookup(project.objects);
  const ids = new Set(pbxReferences(project.root.packageReferences));
  for (const key of project.objects.keys()) {
    const id = pbxString(key);
    if (id !== null) ids.add(id);
  }
  /** @type {import("../index.mjs").SwiftPackage[]} */
  const packages = [];
  for (const id of ids) {
    const entry = get(id);
    const isa = pbxString(entry?.isa);
    if (isa === "XCLocalSwiftPackageReference") {
      packages.push({
        id,
        kind: "local",
        relativePath: pbxString(entry?.relativePath),
      });
    } else if (isa === "XCRemoteSwiftPackageReference") {
      const requirement = object(entry?.requirement);
      packages.push({
        id,
        kind: "remote",
        repositoryURL: pbxString(entry?.repositoryURL),
        requirement:
          requirement &&
          Object.fromEntries(
            Object.entries(requirement).flatMap(([key, value]) => {
              const decoded = pbxString(value);
              return decoded === null ? [] : [[pbxString(key) ?? key, decoded]];
            }),
          ),
      });
    }
  }
  return packages;
}

/**
 * @param {ProjectGraph} project
 * @returns {import("../index.mjs").PackageProduct[]}
 */
export function packageProducts(project) {
  return [...project.objects].flatMap(([id, entry]) =>
    pbxString(entry.isa) === "XCSwiftPackageProductDependency"
      ? [
          {
            id: pbxString(id) ?? id,
            productName: pbxString(entry.productName),
            packageId: pbxString(entry.package),
          },
        ]
      : [],
  );
}

/**
 * @param {ProjectGraph} project
 * @returns {import("../index.mjs").FileReference[]}
 */
export function fileReferences(project) {
  return [
    ...[...project.objects].flatMap(([id, entry]) => {
      const isa = pbxString(entry.isa);
      if (isa !== "PBXFileReference" && isa !== "PBXReferenceProxy") return [];
      const path = pbxString(entry.path);
      return [
        {
          id: pbxString(id) ?? id,
          name:
            pbxString(entry.name) ??
            (path === null ? null : posix.basename(path)),
          path,
          sourceTree: pbxString(entry.sourceTree),
        },
      ];
    }),
    ...anchoredConfigurations(project).values(),
  ];
}
