export interface PbxObject {
  isa: string;
  [key: string]: unknown;
}

export interface ProjectGraph {
  root: PbxObject;
  objects: Map<string, PbxObject>;
}

export interface Project extends ProjectGraph {
  format: "pbxproj" | "xcproj";
  path: string;
  directory: string;
}

export interface Target {
  id: string;
  isa: "PBXNativeTarget" | "PBXAggregateTarget" | "PBXLegacyTarget";
  name: string | null;
  productType: string | null;
  packageProductDependencies: string[];
}

export type ConfigurationOwner = Target | PbxObject | string;
export type BuildSettings = Record<string, unknown>;

export interface BuildConfiguration {
  id: string;
  name: string | null;
  settings: BuildSettings;
  baseConfigurationReference: string | null;
}

export type SwiftPackage =
  | {
      id: string;
      kind: "remote";
      repositoryURL: string | null;
      requirement: Record<string, string> | null;
    }
  | { id: string; kind: "local"; relativePath: string | null };

export interface PackageProduct {
  id: string;
  productName: string | null;
  packageId: string | null;
}

export interface FileReference {
  id: string;
  name: string | null;
  path: string | null;
  sourceTree: string | null;
}

export interface Workspace {
  projects: string[];
  packages: boolean;
}

export interface BuildableReference {
  source: "launch" | "build";
  targetId: string;
  targetName: string | null;
  productName: string | null;
  container: string | null;
}

export interface Scheme {
  name: string;
  path: string;
  buildable: BuildableReference | null;
  buildScripts: boolean;
}

export type XcodeProjectErrorCode =
  | "not-found"
  | "ambiguous"
  | "unreadable"
  | "invalid-project"
  | "invalid-xml"
  | "unsupported";

export declare class XcodeProjectError extends Error {
  constructor(
    code: XcodeProjectErrorCode,
    message: string,
    remedy: string,
    options?: { cause?: unknown; unsupported?: boolean },
  );
  readonly name: "XcodeProjectError";
  readonly code: XcodeProjectErrorCode;
  readonly remedy: string;
  readonly unsupported: boolean;
}

export declare function readProject(path: string): Project;
export declare function parsePbxproj(source: string): ProjectGraph;
export declare function parseXcproj(
  source: string,
  bundleName: string,
): ProjectGraph;
export declare function targets(project: ProjectGraph): Target[];
export declare function buildConfigurations(
  project: ProjectGraph,
  owner: ConfigurationOwner,
): BuildConfiguration[];
export declare function buildSettings(
  project: ProjectGraph,
  target: ConfigurationOwner,
  configuration: string,
): BuildSettings;
export declare function swiftPackages(project: ProjectGraph): SwiftPackage[];
export declare function packageProducts(
  project: ProjectGraph,
): PackageProduct[];
export declare function fileReferences(project: ProjectGraph): FileReference[];
export declare function pbxString(value: unknown): string | null;
export declare function pbxReferences(value: unknown): string[];
export declare function readWorkspace(path: string): Workspace;
export declare function readSchemes(path: string | Project): Scheme[];
