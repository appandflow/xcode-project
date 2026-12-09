import { REPAIR_PROJECT, XcodeProjectError } from "./error.mjs";

/** @param {unknown} value */
export function object(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? /** @type {Record<string, unknown>} */ (value)
    : null;
}

/** @param {unknown} value */
export function pbxString(value) {
  if (typeof value === "number") return String(value);
  if (typeof value !== "string") return null;
  if (!value.startsWith('"')) return value.trim();
  try {
    return /** @type {string} */ (JSON.parse(value));
  } catch (cause) {
    throw new XcodeProjectError(
      "invalid-project",
      "An Xcode project contains an unreadable quoted value.",
      REPAIR_PROJECT,
      {
        cause,
      },
    );
  }
}

/** @param {unknown} value */
export function pbxReferences(value) {
  return Array.isArray(value)
    ? value.flatMap((entry) => {
        const name = pbxString(entry);
        return name === null ? [] : [name];
      })
    : [];
}
