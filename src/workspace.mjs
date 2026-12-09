import { existsSync, readdirSync, realpathSync } from "node:fs";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { XcodeProjectError } from "./error.mjs";
import { projectBundle } from "./project.mjs";
import { readXml } from "./xml.mjs";

/**
 * @param {string} path
 * @returns {import("../index.mjs").Workspace}
 */
export function readWorkspace(path) {
  const file =
    basename(path) === "contents.xcworkspacedata"
      ? path
      : join(path, "contents.xcworkspacedata");
  const containerBase = dirname(dirname(resolve(file)));
  const projects = new Set();
  let packages = false;
  /**
   * @param {ReturnType<typeof readXml>} node
   * @param {string} base
   */
  const walk = (node, base) => {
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
      if (location && here.endsWith(".xcodeproj")) projects.add(here);
      else if (location && existsSync(join(here, "Package.swift")))
        packages = true;
      return;
    }
    for (const child of node.children) walk(child, here);
  };
  walk(readXml(file, "Workspace"), containerBase);
  return { projects: [...projects], packages };
}

/**
 * @param {ReturnType<typeof readXml> | undefined} node
 * @param {string} name
 * @returns {ReturnType<typeof readXml> | undefined}
 */
function descendant(node, name) {
  for (const child of node?.children ?? []) {
    if (child.name === name) return child;
    const match = descendant(child, name);
    if (match) return match;
  }
}

/**
 * @param {string | import("../index.mjs").Project} path
 * @returns {import("../index.mjs").Scheme[]}
 */
export function readSchemes(path) {
  try {
    const input = typeof path === "string" ? path : path.path;
    const workspace =
      basename(input) === "contents.xcworkspacedata" ? dirname(input) : input;
    const owners = basename(workspace).endsWith(".xcworkspace")
      ? [workspace, ...readWorkspace(workspace).projects]
      : [projectBundle(input)];
    const seen = new Set();
    /** @type {import("../index.mjs").Scheme[]} */
    const schemes = [];
    for (const owner of owners) {
      const shared = join(owner, "xcshareddata", "xcschemes");
      if (!existsSync(shared)) continue;
      const directory = realpathSync(shared);
      if (seen.has(directory)) continue;
      seen.add(directory);
      for (const name of readdirSync(directory)
        .filter((name) => name.endsWith(".xcscheme"))
        .sort()) {
        const path = join(directory, name);
        const scheme = readXml(path, "Scheme");
        const build = scheme.children.find(
          ({ name }) => name === "BuildAction",
        );
        const launch = scheme.children.find(
          ({ name }) => name === "LaunchAction",
        );
        const runnable = descendant(launch, "BuildableProductRunnable");
        const entries = build?.children.find(
          ({ name }) => name === "BuildActionEntries",
        );
        const reference =
          descendant(runnable, "BuildableReference") ??
          descendant(entries, "BuildableReference");
        const targetId = reference?.attributes.BlueprintIdentifier;
        schemes.push({
          name: basename(name, ".xcscheme"),
          path,
          buildable:
            targetId && reference
              ? {
                  targetId,
                  targetName: reference.attributes.BlueprintName ?? null,
                  productName: reference.attributes.BuildableName ?? null,
                  container: reference.attributes.ReferencedContainer ?? null,
                }
              : null,
          buildScripts: (build?.children ?? []).some(
            (section) =>
              (section.name === "PreActions" ||
                section.name === "PostActions") &&
              section.children.some(
                ({ name, attributes }) =>
                  name === "ExecutionAction" &&
                  attributes.ActionType ===
                    "Xcode.IDEStandardExecutionActionsCore.ExecutionActionType.ShellScriptAction",
              ),
          ),
        });
      }
    }
    return schemes;
  } catch (cause) {
    if (cause instanceof XcodeProjectError) throw cause;
    throw new XcodeProjectError(
      "unreadable",
      `Could not read shared Xcode schemes: ${cause instanceof Error ? cause.message : String(cause)}`,
      "Check the project or workspace in Xcode.",
      { cause },
    );
  }
}
