import {
  existsSync,
  readFileSync,
  readdirSync,
  realpathSync,
  statSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";
import { REPAIR_PROJECT, XcodeProjectError } from "./error.mjs";
import { parsePbxproj } from "./pbxproj.mjs";
import { parseXcproj } from "./xcproj.mjs";

/** @param {string} path */
export function projectBundle(path) {
  const name = basename(path);
  if (name === "project.pbxproj" || name === "project.xcproj")
    return dirname(path);
  if (name.endsWith(".xcodeproj")) return path;

  const candidates = readdirSync(path, { withFileTypes: true })
    .filter(
      (entry) =>
        entry.name.endsWith(".xcodeproj") &&
        (entry.isDirectory() ||
          (entry.isSymbolicLink() &&
            statSync(join(path, entry.name), {
              throwIfNoEntry: false,
            })?.isDirectory())),
    )
    .map((entry) => entry.name)
    .sort();
  if (candidates.length === 0)
    throw new XcodeProjectError(
      "not-found",
      `No .xcodeproj found in ${path}.`,
      "Pass an Xcode project bundle or project file.",
    );
  if (candidates.length > 1)
    throw new XcodeProjectError(
      "ambiguous",
      `Several .xcodeproj bundles found in ${path}: ${candidates.join(", ")}.`,
      "Pass the path to the .xcodeproj bundle you want.",
    );
  return join(path, candidates[0]);
}

/**
 * @param {string} path
 * @returns {import("../index.mjs").Project}
 */
export function readProject(path) {
  try {
    const bundle = realpathSync(projectBundle(path));
    const name = basename(path);
    const pbx = join(bundle, "project.pbxproj");
    const xc = join(bundle, "project.xcproj");
    const hasPbx = existsSync(pbx);
    const hasXc = existsSync(xc);
    if (hasPbx && hasXc)
      throw new XcodeProjectError(
        "ambiguous",
        `${basename(bundle)} holds both project.pbxproj and project.xcproj, which Xcode refuses to open.`,
        "Determine which file the project uses, remove the obsolete file, and reopen the project in Xcode.",
      );
    if (
      (!hasPbx && !hasXc) ||
      (name === "project.pbxproj" && !hasPbx) ||
      (name === "project.xcproj" && !hasXc)
    )
      throw new XcodeProjectError(
        "not-found",
        `No project definition file found for ${path}.`,
        REPAIR_PROJECT,
      );
    const graph = hasPbx
      ? parsePbxproj(readFileSync(pbx, "utf8"), bundle)
      : parseXcproj(readFileSync(xc, "utf8"), basename(bundle));
    return {
      format: hasPbx ? "pbxproj" : "xcproj",
      path: bundle,
      directory: dirname(bundle),
      ...graph,
    };
  } catch (cause) {
    if (cause instanceof XcodeProjectError) throw cause;
    const missing =
      typeof cause === "object" &&
      cause !== null &&
      "code" in cause &&
      cause.code === "ENOENT";
    throw new XcodeProjectError(
      missing ? "not-found" : "unreadable",
      missing
        ? `No Xcode project found at ${path}.`
        : `Could not read native Xcode project: ${cause instanceof Error ? cause.message : String(cause)}`,
      missing
        ? "Pass an Xcode project bundle or project file."
        : REPAIR_PROJECT,
      {
        cause,
      },
    );
  }
}
