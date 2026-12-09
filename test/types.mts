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
  const found: Target[] = targets(graphs[0]);
  const owners: ConfigurationOwner[] = [root, found[0], found[0].id];
  const configs: BuildConfiguration[] = buildConfigurations(project, owners[0]);
  const settings: BuildSettings = buildSettings(project, found[0], "Debug");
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
  const buildable: BuildableReference | null = schemes[0].buildable;
  const buildableSource: "launch" | "build" | undefined = buildable?.source;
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
    name,
    ids,
    urls,
    products,
    files,
    workspace,
    buildable,
    buildableSource,
    errorCode,
    unsupported,
  };
}
