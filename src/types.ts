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
  baseConfigurationAnchor: string | null;
  baseConfigurationRelativePath: string | null;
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
  source: "launch" | "remote" | "build";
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
