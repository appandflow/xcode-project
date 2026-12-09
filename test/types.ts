import {
  buildConfigurations,
  buildSettings,
  fileReferences,
  packageProducts,
  parsePbxproj,
  parseXcproj,
  pbxReferences,
  pbxString,
  readProject,
  readSchemes,
  readWorkspace,
  swiftPackages,
  targets,
  XcodeProjectError,
  type BuildableReference,
  type BuildConfiguration,
  type BuildSettings,
  type ConfigurationOwner,
  type FileReference,
  type PackageProduct,
  type PbxObject,
  type Project,
  type ProjectGraph,
  type Scheme,
  type SwiftPackage,
  type Target,
  type Workspace,
  type XcodeProjectErrorCode,
} from "xcode-project";

export function checkPublicTypes(path: string, pbx: string, xc: string) {
  const project: Project = readProject(path);
  const format: "pbxproj" | "xcproj" = project.format;
  const graphs: ProjectGraph[] = [
    project,
    parsePbxproj(pbx),
    parseXcproj(xc, "Example.xcodeproj"),
  ];
  const root: PbxObject = project.root;
  const objects: Map<string, PbxObject> = project.objects;
  const firstGraph = graphs[0];
  if (!firstGraph) throw new Error("Missing graph");
  const found: Target[] = targets(firstGraph);
  const firstTarget = found[0];
  if (!firstTarget) throw new Error("Missing target");
  const owners: ConfigurationOwner[] = [root, firstTarget, firstTarget.id];
  const firstOwner = owners[0];
  if (!firstOwner) throw new Error("Missing owner");
  const configs: BuildConfiguration[] = buildConfigurations(
    project,
    firstOwner,
  );
  const firstConfig = configs[0];
  const baseRef: string | null | undefined =
    firstConfig?.baseConfigurationReference;
  const baseAnchor: string | null | undefined =
    firstConfig?.baseConfigurationAnchor;
  const baseRelativePath: string | null | undefined =
    firstConfig?.baseConfigurationRelativePath;
  const settings: BuildSettings = buildSettings(project, firstTarget, "Debug");
  const name: string | null = pbxString(settings.PRODUCT_NAME);
  const ids: string[] = pbxReferences(root.targets);
  const packages: SwiftPackage[] = swiftPackages(project);
  const urls: (string | null)[] = packages.map((pkg) =>
    pkg.kind === "remote" ? pkg.repositoryURL : pkg.relativePath,
  );
  const products: PackageProduct[] = packageProducts(project);
  const files: FileReference[] = fileReferences(project);
  const workspace: Workspace = readWorkspace(path);
  const schemes: Scheme[] = [...readSchemes(project), ...readSchemes(path)];
  const buildable: BuildableReference | null = schemes[0]?.buildable ?? null;
  const buildableSource: "launch" | "remote" | "build" | undefined =
    buildable?.source;
  const buildableSources: BuildableReference["source"][] = [
    "launch",
    "remote",
    "build",
  ];
  const error = new XcodeProjectError(
    "unreadable",
    "Could not read project.",
    "Check the project.",
    { cause: null },
  );
  const errorCode: XcodeProjectErrorCode = error.code;
  const unsupported: boolean = error.unsupported;
  return {
    format,
    objects,
    configs,
    baseRef,
    baseAnchor,
    baseRelativePath,
    name,
    ids,
    urls,
    products,
    files,
    workspace,
    buildable,
    buildableSource,
    buildableSources,
    errorCode,
    unsupported,
  };
}
