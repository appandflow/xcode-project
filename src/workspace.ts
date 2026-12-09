import { existsSync, readdirSync, realpathSync } from "node:fs";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { isEnoent, XcodeProjectError } from "./error.js";
import { projectBundle } from "./project.js";
import type { Project, Scheme, Workspace } from "./types.js";
import { readXml, type Element } from "./xml.js";

export function readWorkspace(path: string): Workspace {
  const file =
    basename(path) === "contents.xcworkspacedata"
      ? path
      : join(path, "contents.xcworkspacedata");
  const containerBase = dirname(dirname(resolve(file)));
  const projects = new Map<string, string>();
  let packages = false;
  const walk = (node: Element, base: string): void => {
    const location = node.attributes.location;
    const fileRef = node.name === "FileRef";
    let here = base;
    if (location) {
      const colon = location.indexOf(":");
      const kind = location.slice(0, colon);
      const value = location.slice(colon + 1);
      if (kind === "group") here = resolve(base, value);
      else if (kind === "container" || kind === "self")
        here = resolve(containerBase, value);
      else if (kind === "absolute" && isAbsolute(value)) here = resolve(value);
      else if (fileRef && !resolve(containerBase, value).endsWith(".xcodeproj"))
        return;
      else
        throw new XcodeProjectError(
          "invalid-xml",
          `Unsupported workspace reference ${location}.`,
          "Repair the workspace reference in Xcode.",
        );
    }
    if (fileRef) {
      if (location && here.endsWith(".xcodeproj")) {
        const key = existsSync(here) ? realpathSync(here) : here;
        if (!projects.has(key)) projects.set(key, here);
      } else if (location && existsSync(join(here, "Package.swift")))
        packages = true;
      return;
    }
    for (const child of node.children) walk(child, here);
  };
  try {
    walk(readXml(file, "Workspace"), containerBase);
  } catch (cause) {
    if (cause instanceof XcodeProjectError) throw cause;
    if (cause instanceof RangeError)
      throw new XcodeProjectError(
        "invalid-xml",
        `Cannot parse ${file}: nesting is too deep.`,
        "Repair the workspace in Xcode.",
        { cause },
      );
    throw new XcodeProjectError(
      "unreadable",
      `Could not read ${file}: ${cause instanceof Error ? cause.message : String(cause)}`,
      "Check the workspace in Xcode.",
      { cause },
    );
  }
  return { projects: [...projects.values()], packages };
}

function descendant(
  node: Element | undefined,
  name: string,
): Element | undefined {
  for (const child of node?.children ?? []) {
    if (child.name === name) return child;
    const match = descendant(child, name);
    if (match) return match;
  }
  return undefined;
}

export function readSchemes(path: string | Project): Scheme[] {
  const displayPath = typeof path === "string" ? path : path.path;
  try {
    let owners: string[];
    if (typeof path !== "string") {
      realpathSync(path.path);
      owners = [path.path];
    } else {
      const isWorkspaceFile = basename(path) === "contents.xcworkspacedata";
      const workspace = isWorkspaceFile ? dirname(path) : path;
      if (isWorkspaceFile || basename(workspace).endsWith(".xcworkspace")) {
        owners = [workspace, ...readWorkspace(path).projects];
      } else {
        const name = basename(path);
        if (name === "project.pbxproj" || name === "project.xcproj")
          realpathSync(path);
        const bundle = projectBundle(path);
        realpathSync(bundle);
        owners = [bundle];
      }
    }
    const seen = new Set<string>();
    const schemes: Scheme[] = [];
    for (const owner of owners) {
      const shared = join(owner, "xcshareddata", "xcschemes");
      if (!existsSync(shared)) continue;
      const directory = realpathSync(shared);
      if (seen.has(directory)) continue;
      seen.add(directory);
      for (const name of readdirSync(directory)
        .filter((entry) => entry.endsWith(".xcscheme"))
        .sort()) {
        const schemePath = join(shared, name);
        const scheme = readXml(schemePath, "Scheme");
        const build = scheme.children.find(
          ({ name: tag }) => tag === "BuildAction",
        );
        const launch = scheme.children.find(
          ({ name: tag }) => tag === "LaunchAction",
        );
        const entries = build?.children.find(
          ({ name: tag }) => tag === "BuildActionEntries",
        );
        const launchReference = descendant(
          descendant(launch, "BuildableProductRunnable"),
          "BuildableReference",
        );
        const remoteReference = launchReference
          ? undefined
          : descendant(
              descendant(launch, "RemoteRunnable"),
              "BuildableReference",
            );
        const reference =
          launchReference ??
          remoteReference ??
          descendant(entries, "BuildableReference");
        const source = launchReference
          ? "launch"
          : remoteReference
            ? "remote"
            : "build";
        const targetId = reference?.attributes.BlueprintIdentifier;
        schemes.push({
          name: basename(name, ".xcscheme"),
          path: schemePath,
          buildable:
            targetId && reference
              ? {
                  source,
                  targetId,
                  targetName: reference.attributes.BlueprintName ?? null,
                  productName: reference.attributes.BuildableName ?? null,
                  container: reference.attributes.ReferencedContainer ?? null,
                }
              : null,
          buildScripts: descendant(scheme, "ExecutionAction") !== undefined,
        });
      }
    }
    return schemes;
  } catch (cause) {
    if (cause instanceof XcodeProjectError) throw cause;
    const missing = isEnoent(cause);
    throw new XcodeProjectError(
      missing ? "not-found" : "unreadable",
      missing
        ? `No Xcode project or workspace found at ${displayPath}.`
        : `Could not read shared Xcode schemes: ${cause instanceof Error ? cause.message : String(cause)}`,
      missing
        ? "Pass an existing Xcode project or workspace."
        : "Check the project or workspace in Xcode.",
      { cause },
    );
  }
}
