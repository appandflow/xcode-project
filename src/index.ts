export { XcodeProjectError } from "./error.js";
export { readProject } from "./project.js";
export { parsePbxproj } from "./pbxproj.js";
export { parseXcproj } from "./xcproj.js";
export {
  buildConfigurations,
  buildSettings,
  fileReferences,
  packageProducts,
  swiftPackages,
  targets,
} from "./accessors.js";
export { pbxReferences, pbxString } from "./values.js";
export { readSchemes, readWorkspace } from "./workspace.js";
export type {
  BuildableReference,
  BuildConfiguration,
  BuildSettings,
  ConfigurationOwner,
  FileReference,
  PackageProduct,
  PbxObject,
  Project,
  ProjectGraph,
  Scheme,
  SwiftPackage,
  Target,
  Workspace,
  XcodeProjectErrorCode,
} from "./types.js";
