import { REPAIR_PROJECT, XcodeProjectError } from "./error.mjs";

/** @param {unknown} value */
export function object(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? /** @type {Record<string, unknown>} */ (value)
    : null;
}

const ESCAPES = new Map([
  ["a", "\x07"],
  ["b", "\b"],
  ["f", "\f"],
  ["n", "\n"],
  ["r", "\r"],
  ["t", "\t"],
  ["v", "\v"],
  ['"', '"'],
  ["'", "'"],
  ["\\", "\\"],
]);

function unreadableQuotedValue() {
  return new XcodeProjectError(
    "invalid-project",
    "An Xcode project contains an unreadable quoted value.",
    REPAIR_PROJECT,
  );
}

/** @param {unknown} value */
export function pbxString(value) {
  if (typeof value === "number") return String(value);
  if (typeof value !== "string") return null;
  if (!value.startsWith('"')) return value.trim();
  let result = "";
  let i = 1;
  while (i < value.length) {
    const ch = value[i];
    if (ch === '"') {
      if (i !== value.length - 1) throw unreadableQuotedValue();
      return result;
    }
    if (ch !== "\\") {
      result += ch;
      i++;
      continue;
    }
    if (i + 1 >= value.length) throw unreadableQuotedValue();
    const next = value[i + 1];
    const simple = ESCAPES.get(next);
    if (simple !== undefined) {
      result += simple;
      i += 2;
    } else if (
      (next === "U" || next === "u") &&
      /^[0-9a-fA-F]{4}$/.test(value.slice(i + 2, i + 6))
    ) {
      result += String.fromCharCode(parseInt(value.slice(i + 2, i + 6), 16));
      i += 6;
    } else if (next >= "0" && next <= "7") {
      const octal = /^[0-7]{1,3}/.exec(value.slice(i + 1, i + 4))?.[0] ?? next;
      result += String.fromCharCode(parseInt(octal, 8));
      i += 1 + octal.length;
    } else {
      result += next;
      i += 2;
    }
  }
  throw unreadableQuotedValue();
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
