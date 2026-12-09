export { XcodeProjectError } from "./src/error.mjs";
export { readProject } from "./src/project.mjs";
export { parsePbxproj } from "./src/pbxproj.mjs";
export { parseXcproj } from "./src/xcproj.mjs";
export {
  buildConfigurations,
  buildSettings,
  fileReferences,
  packageProducts,
  swiftPackages,
  targets,
} from "./src/accessors.mjs";
export { pbxReferences, pbxString } from "./src/values.mjs";
export { readSchemes, readWorkspace } from "./src/workspace.mjs";
