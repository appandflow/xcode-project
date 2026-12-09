import { posix } from "node:path";
import { object, pbxReferences, pbxString } from "./values.mjs";

/** @typedef {import("../index.mjs").ProjectGraph} ProjectGraph */
/** @typedef {import("../index.mjs").ConfigurationOwner} ConfigurationOwner */

/**
 * @param {ProjectGraph} project
 * @returns {import("../index.mjs").Target[]}
 */
export function targets(project) {
  return pbxReferences(project.root.targets).flatMap((id) => {
    const entry = project.objects.get(id);
    const isa = entry?.isa;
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
  const entry =
    typeof owner === "string"
      ? project.objects.get(owner)
      : "buildConfigurationList" in owner
        ? owner
        : typeof owner.id === "string"
          ? project.objects.get(owner.id)
          : undefined;
  const list = project.objects.get(
    pbxString(entry?.buildConfigurationList) ?? "",
  );
  return pbxReferences(list?.buildConfigurations).flatMap((id) => {
    const configuration = project.objects.get(id);
    if (!configuration) return [];
    return [
      {
        id,
        name: pbxString(configuration.name),
        settings: object(configuration.buildSettings) ?? {},
        baseConfigurationReference: pbxString(
          configuration.baseConfigurationReference,
        ),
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
  return { ...projectSettings, ...targetSettings };
}

/**
 * @param {ProjectGraph} project
 * @returns {import("../index.mjs").SwiftPackage[]}
 */
export function swiftPackages(project) {
  const ids = new Set([
    ...pbxReferences(project.root.packageReferences),
    ...project.objects.keys(),
  ]);
  /** @type {import("../index.mjs").SwiftPackage[]} */
  const packages = [];
  for (const id of ids) {
    const entry = project.objects.get(id);
    if (entry?.isa === "XCLocalSwiftPackageReference") {
      packages.push({
        id,
        kind: "local",
        relativePath: pbxString(entry.relativePath),
      });
    } else if (entry?.isa === "XCRemoteSwiftPackageReference") {
      const requirement = object(entry.requirement);
      packages.push({
        id,
        kind: "remote",
        repositoryURL: pbxString(entry.repositoryURL),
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
    entry.isa === "XCSwiftPackageProductDependency"
      ? [
          {
            id,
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
  return [...project.objects].flatMap(([id, entry]) => {
    if (entry.isa !== "PBXFileReference" && entry.isa !== "PBXReferenceProxy")
      return [];
    const path = pbxString(entry.path);
    return [
      {
        id,
        name:
          pbxString(entry.name) ??
          (path === null ? null : posix.basename(path)),
        path,
        sourceTree: pbxString(entry.sourceTree),
      },
    ];
  });
}
