import { posix } from "node:path";
import type {
  BuildConfiguration,
  BuildSettings,
  ConfigurationOwner,
  FileReference,
  PackageProduct,
  PbxObject,
  ProjectGraph,
  SwiftPackage,
  Target,
} from "./types.js";
import { object, pbxField, pbxReferences, pbxString } from "./values.js";

function lookup(
  objects: Map<string, PbxObject>,
): (id: string | null | undefined) => PbxObject | undefined {
  let decoded: Map<string, PbxObject> | undefined;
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

export function targets(project: ProjectGraph): Target[] {
  const get = lookup(project.objects);
  return pbxReferences(pbxField(project.root, "targets")).flatMap((id) => {
    const entry = get(id);
    const isa = pbxString(pbxField(entry, "isa"));
    if (
      isa !== "PBXNativeTarget" &&
      isa !== "PBXAggregateTarget" &&
      isa !== "PBXLegacyTarget"
    )
      return [];
    const direct = pbxReferences(pbxField(entry, "packageProductDependencies"));
    const seen = new Set(direct);
    const packageProductDependencies = [...direct];
    for (const depId of pbxReferences(pbxField(entry, "dependencies"))) {
      const dependency = get(depId);
      if (pbxString(pbxField(dependency, "isa")) !== "PBXTargetDependency")
        continue;
      const productRef = pbxString(pbxField(dependency, "productRef"));
      if (productRef !== null && !seen.has(productRef)) {
        seen.add(productRef);
        packageProductDependencies.push(productRef);
      }
    }
    return [
      {
        id,
        isa,
        name: pbxString(pbxField(entry, "name")),
        productType: pbxString(pbxField(entry, "productType")),
        packageProductDependencies,
      },
    ];
  });
}

export function buildConfigurations(
  project: ProjectGraph,
  owner: ConfigurationOwner,
): BuildConfiguration[] {
  const get = lookup(project.objects);
  const entry =
    typeof owner === "string"
      ? get(owner)
      : pbxField(
            owner as unknown as Record<string, unknown>,
            "buildConfigurationList",
          ) !== undefined
        ? (owner as PbxObject)
        : typeof owner.id === "string"
          ? get(owner.id)
          : undefined;
  const list = get(pbxString(pbxField(entry, "buildConfigurationList")));
  return pbxReferences(pbxField(list, "buildConfigurations")).flatMap((id) => {
    const configuration = get(id);
    if (!configuration) return [];
    return [
      {
        id,
        name: pbxString(pbxField(configuration, "name")),
        settings: object(pbxField(configuration, "buildSettings")) ?? {},
        baseConfigurationReference: pbxString(
          pbxField(configuration, "baseConfigurationReference"),
        ),
        baseConfigurationAnchor: pbxString(
          pbxField(configuration, "baseConfigurationReferenceAnchor"),
        ),
        baseConfigurationRelativePath: pbxString(
          pbxField(configuration, "baseConfigurationReferenceRelativePath"),
        ),
      },
    ];
  });
}

export function buildSettings(
  project: ProjectGraph,
  target: ConfigurationOwner,
  configuration: string,
): BuildSettings {
  const projectSettings = buildConfigurations(project, project.root).find(
    ({ name }) => name === configuration,
  )?.settings;
  const targetSettings = buildConfigurations(project, target).find(
    ({ name }) => name === configuration,
  )?.settings;
  const merged: BuildSettings = Object.create(null) as BuildSettings;
  for (const source of [projectSettings, targetSettings]) {
    if (!source) continue;
    for (const [key, value] of Object.entries(source))
      merged[pbxString(key) ?? key] = value;
  }
  return merged;
}

export function swiftPackages(project: ProjectGraph): SwiftPackage[] {
  const get = lookup(project.objects);
  const ids = new Set(
    pbxReferences(pbxField(project.root, "packageReferences")),
  );
  for (const key of project.objects.keys()) {
    const id = pbxString(key);
    if (id !== null) ids.add(id);
  }
  const packages: SwiftPackage[] = [];
  for (const id of ids) {
    const entry = get(id);
    const isa = pbxString(pbxField(entry, "isa"));
    if (isa === "XCLocalSwiftPackageReference") {
      packages.push({
        id,
        kind: "local",
        relativePath: pbxString(pbxField(entry, "relativePath")),
      });
    } else if (isa === "XCRemoteSwiftPackageReference") {
      const requirement = object(pbxField(entry, "requirement"));
      packages.push({
        id,
        kind: "remote",
        repositoryURL: pbxString(pbxField(entry, "repositoryURL")),
        requirement:
          requirement &&
          Object.fromEntries(
            Object.entries(requirement).flatMap(([key, value]) => {
              const decoded = pbxString(value);
              return decoded === null
                ? []
                : ([[pbxString(key) ?? key, decoded]] as const);
            }),
          ),
      });
    }
  }
  return packages;
}

export function packageProducts(project: ProjectGraph): PackageProduct[] {
  return [...project.objects].flatMap(([id, entry]) =>
    pbxString(pbxField(entry, "isa")) === "XCSwiftPackageProductDependency"
      ? [
          {
            id: pbxString(id) ?? id,
            productName: pbxString(pbxField(entry, "productName")),
            packageId: pbxString(pbxField(entry, "package")),
          },
        ]
      : [],
  );
}

export function fileReferences(project: ProjectGraph): FileReference[] {
  return [...project.objects].flatMap(([id, entry]) => {
    const isa = pbxString(pbxField(entry, "isa"));
    if (isa !== "PBXFileReference" && isa !== "PBXReferenceProxy") return [];
    const path = pbxString(pbxField(entry, "path"));
    return [
      {
        id: pbxString(id) ?? id,
        name:
          pbxString(pbxField(entry, "name")) ??
          (path === null ? null : posix.basename(path)),
        path,
        sourceTree: pbxString(pbxField(entry, "sourceTree")),
      },
    ];
  });
}
