import { REPAIR_PROJECT, XcodeProjectError } from "./error.js";
import type { PbxObject, ProjectGraph } from "./types.js";
import { object, pbxField, pbxString } from "./values.js";

const SPACE = /\s/;
const LITERAL_END = /[\s,;(){}=]/;

class Reader {
  at = 0;
  readonly source: string;

  constructor(source: string) {
    this.source = source;
  }

  parseDocument(): unknown {
    const value = this.value();
    this.skip();
    if (this.at < this.source.length)
      this.fail("unexpected text after the project");
    return value;
  }

  fail(reason: string): never {
    throw new XcodeProjectError(
      "invalid-project",
      `Cannot parse project.pbxproj: ${reason} at offset ${this.at}.`,
      REPAIR_PROJECT,
    );
  }

  skip(): void {
    const { source } = this;
    while (this.at < source.length) {
      if (SPACE.test(source.charAt(this.at))) this.at++;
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

  expect(char: string): void {
    this.skip();
    if (this.source[this.at] !== char) this.fail(`expected "${char}"`);
    this.at++;
  }

  value(): unknown {
    this.skip();
    const char = this.source[this.at];
    if (char === "{") return this.dictionary();
    if (char === "(") return this.list();
    return this.string();
  }

  dictionary(): Record<string, unknown> {
    this.at++;
    const result: Record<string, unknown> = Object.create(null) as Record<
      string,
      unknown
    >;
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

  list(): unknown[] {
    this.at++;
    const result: unknown[] = [];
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

  string(): string {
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
    while (
      this.at < source.length &&
      !LITERAL_END.test(source.charAt(this.at))
    ) {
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

export function parsePbxSyntax(source: string): unknown {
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

export function parsePbxprojDocument(
  source: string,
  bundle?: string,
): ProjectGraph {
  const project = object(parsePbxSyntax(source));
  const objects = new Map<string, PbxObject>();
  const collect = (value: unknown): void => {
    for (const [id, entry] of Object.entries(object(value) ?? {})) {
      const record = object(entry);
      if (!record) continue;
      if (typeof pbxField(record, "isa") === "string")
        objects.set(id, record as PbxObject);
      else collect(record);
    }
  };
  try {
    collect(pbxField(project, "objects"));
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
  const rootId = pbxString(pbxField(project, "rootObject"));
  const root =
    rootId === null
      ? undefined
      : (objects.get(rootId) ??
        [...objects].find(([key]) => pbxString(key) === rootId)?.[1]);
  if (!root || pbxString(pbxField(root, "isa")) !== "PBXProject")
    throw new XcodeProjectError(
      "invalid-project",
      `No Xcode project object in ${bundle ?? "project.pbxproj"}.`,
      "Repair the project in Xcode.",
    );
  return { root, objects };
}

export function parsePbxproj(source: string): ProjectGraph {
  return parsePbxprojDocument(source);
}
