import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildSettings,
  parsePbxproj,
  pbxReferences,
  pbxString,
  targets,
  XcodeProjectError,
} from "xcode-project";
import { parsePbxSyntax } from "../src/pbxproj.mjs";

test("pbxproj syntax keeps raw identifiers, versions, strings and expansions", () => {
  const source = String.raw`// !$*UTF8*$!
{
  objectVersion = 0054;
  rootObject = 680759612239798500290469 /* Project object */;
  empty = "";
  quoted = "a \"b\"; (c) = {d}";
  version = 1.0;
  list = (
    one /* first */,
    "two, three"
  );
  nothing = ( );
  /* Begin Section */
  nested = { inner = $(A_$(B)); };
}`;
  assert.deepEqual(JSON.parse(JSON.stringify(parsePbxSyntax(source))), {
    objectVersion: "0054",
    rootObject: "680759612239798500290469",
    empty: '""',
    quoted: String.raw`"a \"b\"; (c) = {d}"`,
    version: "1.0",
    list: ["one", '"two, three"'],
    nothing: [],
    nested: { inner: "$(A_$(B))" },
  });
});

test("pbxproj retains the order, prototypes and raw values of the object graph", () => {
  const { objects, root } = parsePbxproj(String.raw`{
    rootObject = "ROOT";
    objects = {
      Section = {
        Z = { name = "Zed"; isa = PBXNativeTarget; __proto__ = safe; };
        A = { isa = PBXLegacyTarget; name = Aye; };
      };
      ROOT = { isa = PBXProject; targets = ("Z", A,); literal = $(SRCROOT)/file; };
    };
  }`);
  assert.deepEqual([...objects.keys()], ["Z", "A", "ROOT"]);
  assert.deepEqual(Object.keys(objects.get("Z")), ["name", "isa", "__proto__"]);
  assert.equal(Object.getPrototypeOf(objects.get("Z")), null);
  assert.equal(objects.get("Z").__proto__, "safe");
  assert.equal(objects.get("Z").name, '"Zed"');
  assert.equal(root, objects.get("ROOT"));
  assert.equal(root.literal, "$(SRCROOT)/file");
  assert.deepEqual(
    targets({ root, objects }).map(({ name, isa }) => [name, isa]),
    [
      ["Zed", "PBXNativeTarget"],
      ["Aye", "PBXLegacyTarget"],
    ],
  );
});

test("pbxproj graph keeps quoted setting keys and synchronized groups", () => {
  const graph = parsePbxproj(`{
    rootObject = PROJECT;
    objects = {
      PROJECT = { isa = PBXProject; mainGroup = GROUP; targets = (APP); };
      GROUP = { isa = PBXFileSystemSynchronizedRootGroup; path = Sources; sourceTree = "<group>"; };
      APP = { isa = PBXNativeTarget; buildConfigurationList = LIST; name = Test; };
      LIST = { isa = XCConfigurationList; buildConfigurations = (CONFIG); };
      CONFIG = {
        isa = XCBuildConfiguration;
        name = Debug;
        buildSettings = {
          SDKROOT = iphoneos;
          "SWIFT_EXEC[sdk=iphonesimulator*]" /* compiler override */ = "$(SRCROOT)/swiftc";
          "SDKROOT[sdk=macosx*]" /* alternate platform */ = macosx;
        };
      };
    };
  }`);
  assert.equal(
    graph.objects.get(graph.root.mainGroup).isa,
    "PBXFileSystemSynchronizedRootGroup",
  );
  assert.deepEqual(buildSettings(graph, targets(graph)[0], "Debug"), {
    SDKROOT: "iphoneos",
    '"SWIFT_EXEC[sdk=iphonesimulator*]"': '"$(SRCROOT)/swiftc"',
    '"SDKROOT[sdk=macosx*]"': "macosx",
  });
});

for (const [name, source, reason, offset] of [
  ["comment", "{} /* no end", "unterminated comment", 3],
  ["quoted value", '{ name = "no end', "unterminated string", 16],
  ["delimiter", "{ name = (one two); }", 'expected "," or ")"', 14],
  ["terminator", "{ name = value }", 'expected ";"', 15],
  ["trailing text", "{} x", "unexpected text after the project", 3],
]) {
  test(`pbxproj reports the offset for a malformed ${name}`, () => {
    assert.throws(
      () => parsePbxproj(source),
      (error) => {
        assert.ok(error instanceof XcodeProjectError);
        assert.equal(error.code, "invalid-project");
        assert.equal(
          error.message,
          `Cannot parse project.pbxproj: ${reason} at offset ${offset}.`,
        );
        return true;
      },
    );
  });
}

test("pbxproj needs a PBXProject root", () => {
  assert.throws(
    () =>
      parsePbxproj(
        "{ rootObject = X; objects = { X = { isa = PBXGroup; }; }; }",
      ),
    {
      name: "XcodeProjectError",
      code: "invalid-project",
      message: /No Xcode project object/,
    },
  );
});

test("raw value decoders match the pbxproj calling convention", () => {
  assert.equal(pbxString(5), "5");
  assert.equal(pbxString("  unquoted "), "unquoted");
  assert.equal(pbxString('"  literal  "'), "  literal  ");
  assert.equal(pbxString('"a\\nb"'), "a\nb");
  assert.equal(pbxString(undefined), null);
  assert.deepEqual(pbxReferences(['"A"', {}, 1, " B "]), ["A", "1", "B"]);
  assert.deepEqual(pbxReferences("A"), []);
  assert.throws(() => pbxString('"no end'), {
    name: "XcodeProjectError",
    message: /unreadable quoted value/,
  });
});
