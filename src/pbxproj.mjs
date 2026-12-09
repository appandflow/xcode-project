import { REPAIR_PROJECT, XcodeProjectError } from "./error.mjs";
import { object, pbxString } from "./values.mjs";

const SPACE = /\s/;
const LITERAL_END = /[\s,;(){}=]/;

class Reader {
  at = 0;

  /** @param {string} source */
  constructor(source) {
    this.source = source;
  }

  parseDocument() {
    const value = this.value();
    this.skip();
    if (this.at < this.source.length)
      this.fail("unexpected text after the project");
    return value;
  }

  /** @param {string} reason */
  fail(reason) {
    throw new XcodeProjectError(
      "invalid-project",
      `Cannot parse project.pbxproj: ${reason} at offset ${this.at}.`,
      REPAIR_PROJECT,
    );
  }

  skip() {
    const { source } = this;
    while (this.at < source.length) {
      if (SPACE.test(source[this.at])) this.at++;
      else if (source.startsWith("/*", this.at)) {
        const end = source.indexOf("*/", this.at + 2);
        if (end < 0) this.fail("unterminated comment");
        this.at = end + 2;
      } else if (source.startsWith("//", this.at)) {
        const end = source.indexOf("\n", this.at);
        this.at = end < 0 ? source.length : end + 1;
      } else break;
    }
  }

  /** @param {string} char */
  expect(char) {
    this.skip();
    if (this.source[this.at] !== char) this.fail(`expected "${char}"`);
    this.at++;
  }

  /** @returns {unknown} */
  value() {
    this.skip();
    const char = this.source[this.at];
    if (char === "{") return this.dictionary();
    if (char === "(") return this.list();
    return this.string();
  }

  dictionary() {
    this.at++;
    /** @type {Record<string, unknown>} */
    const result = Object.create(null);
    for (;;) {
      this.skip();
      if (this.source[this.at] === "}") break;
      const key = this.string();
      this.expect("=");
      result[key] = this.value();
      this.expect(";");
    }
    this.at++;
    return result;
  }

  list() {
    this.at++;
    /** @type {unknown[]} */
    const result = [];
    for (;;) {
      this.skip();
      if (this.source[this.at] === ")") break;
      result.push(this.value());
      this.skip();
      if (this.source[this.at] === ",") this.at++;
      else if (this.source[this.at] !== ")") this.fail('expected "," or ")"');
    }
    this.at++;
    return result;
  }

  string() {
    const { source } = this;
    const start = this.at;
    if (source[start] === '"') {
      this.at++;
      while (this.at < source.length && source[this.at] !== '"')
        this.at += source[this.at] === "\\" ? 2 : 1;
      if (this.at >= source.length) this.fail("unterminated string");
      this.at++;
      return source.slice(start, this.at);
    }
    while (this.at < source.length && !LITERAL_END.test(source[this.at])) {
      if (source.startsWith("$(", this.at)) {
        let depth = 0;
        this.at++;
        do {
          if (source[this.at] === "(") depth++;
          else if (source[this.at] === ")") depth--;
          this.at++;
        } while (this.at < source.length && depth > 0);
      } else this.at++;
    }
    if (this.at === start) this.fail("expected a value");
    return source.slice(start, this.at);
  }
}

/** @param {string} source */
export function parsePbxSyntax(source) {
  try {
    return new Reader(source).parseDocument();
  } catch (cause) {
    if (cause instanceof RangeError)
      throw new XcodeProjectError(
        "invalid-project",
        "Cannot parse project.pbxproj: nesting is too deep.",
        REPAIR_PROJECT,
        { cause },
      );
    throw cause;
  }
}

/**
 * @param {string} source
 * @param {string} [bundle]
 * @returns {import("../index.mjs").ProjectGraph}
 */
export function parsePbxproj(source, bundle) {
  const project = object(parsePbxSyntax(source));
  /** @type {Map<string, import("../index.mjs").PbxObject>} */
  const objects = new Map();
  /** @param {unknown} value */
  const collect = (value) => {
    for (const [id, entry] of Object.entries(object(value) ?? {})) {
      const record = object(entry);
      if (!record) continue;
      if (typeof record.isa === "string")
        objects.set(
          id,
          /** @type {import("../index.mjs").PbxObject} */ (record),
        );
      else collect(record);
    }
  };
  try {
    collect(project?.objects);
  } catch (cause) {
    if (cause instanceof RangeError)
      throw new XcodeProjectError(
        "invalid-project",
        `Cannot parse ${bundle ?? "project.pbxproj"}: nesting is too deep.`,
        REPAIR_PROJECT,
        { cause },
      );
    throw cause;
  }
  const rootId = pbxString(project?.rootObject);
  const root =
    rootId === null
      ? undefined
      : (objects.get(rootId) ??
        [...objects].find(([key]) => pbxString(key) === rootId)?.[1]);
  if (!root || pbxString(root.isa) !== "PBXProject")
    throw new XcodeProjectError(
      "invalid-project",
      `No Xcode project object in ${bundle ?? "project.pbxproj"}.`,
      "Repair the project in Xcode.",
    );
  return { root, objects };
}
