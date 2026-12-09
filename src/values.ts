import { REPAIR_PROJECT, XcodeProjectError } from "./error.js";

export function object(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

const ESCAPES = new Map<string, string>([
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

function unreadableQuotedValue(): XcodeProjectError {
  return new XcodeProjectError(
    "invalid-project",
    "An Xcode project contains an unreadable quoted value.",
    REPAIR_PROJECT,
  );
}

export function pbxString(value: unknown): string | null {
  if (typeof value === "number") return String(value);
  if (typeof value !== "string") return null;
  if (!value.startsWith('"')) return value.trim();
  let result = "";
  let i = 1;
  while (i < value.length) {
    const ch = value.charAt(i);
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
    const next = value.charAt(i + 1);
    const simple = ESCAPES.get(next);
    if (simple !== undefined) {
      result += simple;
      i += 2;
    } else if (next === "U" || next === "u") {
      // CoreFoundation accepts 1 to 4 hex digits after \U.
      const hex = /^[0-9a-fA-F]{1,4}/.exec(value.slice(i + 2, i + 6))?.[0];
      if (hex) {
        result += String.fromCharCode(parseInt(hex, 16));
        i += 2 + hex.length;
      } else {
        result += next;
        i += 2;
      }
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

export function pbxReferences(value: unknown): string[] {
  return Array.isArray(value)
    ? value.flatMap((entry) => {
        const name = pbxString(entry);
        return name === null ? [] : [name];
      })
    : [];
}

export function pbxField(
  record: Record<string, unknown> | null | undefined,
  name: string,
): unknown {
  if (!record) return undefined;
  if (Object.hasOwn(record, name)) return record[name];
  for (const [key, value] of Object.entries(record)) {
    if (key.startsWith('"') && pbxString(key) === name) return value;
  }
  return undefined;
}
