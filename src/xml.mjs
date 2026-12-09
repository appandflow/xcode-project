import { readFileSync } from "node:fs";
import { XcodeProjectError } from "./error.mjs";

/** @typedef {{name: string, attributes: Record<string, string>, children: Element[]}} Element */

const ENTITIES = new Map([
  ["amp", "&"],
  ["apos", "'"],
  ["gt", ">"],
  ["lt", "<"],
  ["quot", '"'],
]);

/** @param {string} value */
function decode(value) {
  return value.replace(/&(?:([^&;<\s]+);)?/g, (_, entity) => {
    const named = ENTITIES.get(entity);
    if (named !== undefined) return named;
    const number = /^#x[0-9a-f]+$/i.test(entity)
      ? parseInt(entity.slice(2), 16)
      : /^#[0-9]+$/.test(entity)
        ? Number(entity.slice(1))
        : NaN;
    if (
      number === 9 ||
      number === 10 ||
      number === 13 ||
      (number >= 0x20 && number <= 0xd7ff) ||
      (number >= 0xe000 && number <= 0xfffd) ||
      (number >= 0x10000 && number <= 0x10ffff)
    )
      return String.fromCodePoint(number);
    throw new Error(`Invalid XML entity ${entity ? `&${entity};` : "&"}.`);
  });
}

/** @param {string} source */
function parseXml(source) {
  const name = /[:A-Z_a-z][:\w.-]*/y;
  const attribute = /\s+([:A-Z_a-z][:\w.-]*)\s*=\s*(?:"([^"<]*)"|'([^'<]*)')/y;
  const tagEnd = /\s*(\/?>)/y;
  /** @type {Element[]} */
  const stack = [];
  /** @type {Element | undefined} */
  let root;
  let at = 0;

  while (at < source.length) {
    if (source[at] !== "<") {
      const next = source.indexOf("<", at);
      const end = next < 0 ? source.length : next;
      const value = source.slice(at, end);
      if (stack.length) decode(value);
      else if (value.trim())
        throw new Error(`Unexpected XML text at offset ${at}.`);
      at = end;
      continue;
    }

    const comment = source.startsWith("<!--", at);
    const instruction = source.startsWith("<?", at);
    const cdata = stack.length > 0 && source.startsWith("<![CDATA[", at);
    if (comment || instruction || cdata) {
      const endMarker = comment ? "-->" : instruction ? "?>" : "]]>";
      const end = source.indexOf(
        endMarker,
        at + (comment ? 4 : instruction ? 2 : 9),
      );
      if (end < 0) throw new Error(`Unterminated XML section at offset ${at}.`);
      at = end + endMarker.length;
      continue;
    }
    if (source.startsWith("<!", at))
      throw new Error("Unsupported XML document.");

    const closing = source.startsWith("</", at);
    name.lastIndex = at + (closing ? 2 : 1);
    const match = name.exec(source);
    if (!match) throw new Error(`Invalid XML tag at offset ${at}.`);
    const tag = match[0];
    at = name.lastIndex;
    /** @type {Element} */
    const element = {
      name: tag,
      attributes: Object.create(null),
      children: [],
    };
    if (!closing) {
      attribute.lastIndex = at;
      for (
        let field = attribute.exec(source);
        field;
        field = attribute.exec(source)
      ) {
        const key = field[1];
        if (Object.hasOwn(element.attributes, key))
          throw new Error(`Duplicate XML attribute ${key}.`);
        element.attributes[key] = decode(
          (field[2] ?? field[3]).replace(/\r\n?|[\n\t]/g, " "),
        );
        at = attribute.lastIndex;
      }
    }
    tagEnd.lastIndex = at;
    const end = tagEnd.exec(source)?.[1];
    if (!end || (closing && end !== ">"))
      throw new Error(`Invalid XML tag ending at offset ${at}.`);
    at = tagEnd.lastIndex;

    if (closing) {
      if (stack.pop()?.name !== tag)
        throw new Error(`Unexpected XML closing tag </${tag}>.`);
    } else {
      const parent = stack.at(-1);
      if (parent) parent.children.push(element);
      else if (root) throw new Error("Multiple XML root elements.");
      else root = element;
      if (end !== "/>") stack.push(element);
    }
  }
  if (!root || stack.length) throw new Error("Incomplete XML document.");
  return root;
}

/**
 * @param {string} path
 * @param {string} rootName
 */
export function readXml(path, rootName) {
  let source;
  try {
    source = readFileSync(path, "utf8");
  } catch (cause) {
    throw new XcodeProjectError(
      "unreadable",
      `Could not read ${path}: ${cause instanceof Error ? cause.message : String(cause)}`,
      "Check the workspace or shared scheme in Xcode.",
      { cause },
    );
  }
  try {
    const root = parseXml(source);
    if (root.name !== rootName)
      throw new Error(`Expected a <${rootName}> root element.`);
    return root;
  } catch (cause) {
    throw new XcodeProjectError(
      "invalid-xml",
      `Cannot parse ${path}: ${cause instanceof Error ? cause.message : String(cause)}`,
      "Repair the workspace or shared scheme in Xcode.",
      { cause },
    );
  }
}
