import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildConfigurations,
  buildSettings,
  fileReferences,
  packageProducts,
  parsePbxproj,
  pbxReferences,
  pbxString,
  swiftPackages,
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
  assert.deepEqual(
    { ...graph.objects.get("CONFIG").buildSettings },
    {
      SDKROOT: "iphoneos",
      '"SWIFT_EXEC[sdk=iphonesimulator*]"': '"$(SRCROOT)/swiftc"',
      '"SDKROOT[sdk=macosx*]"': "macosx",
    },
  );
  const settings = buildSettings(graph, targets(graph)[0], "Debug");
  assert.equal(Object.getPrototypeOf(settings), null);
  assert.deepEqual(
    { ...settings },
    {
      SDKROOT: "iphoneos",
      "SWIFT_EXEC[sdk=iphonesimulator*]": '"$(SRCROOT)/swiftc"',
      "SDKROOT[sdk=macosx*]": "macosx",
    },
  );
});

test("buildSettings merges by decoded key with null prototype while preserving raw dictionaries", () => {
  const graph = parsePbxproj(`{
    rootObject = PROJECT;
    objects = {
      PROJECT = { isa = PBXProject; buildConfigurationList = P_LIST; targets = (APP); };
      P_LIST = { isa = XCConfigurationList; buildConfigurations = (P_DEBUG); };
      P_DEBUG = {
        isa = XCBuildConfiguration;
        name = Debug;
        buildSettings = {
          PRODUCT_BUNDLE_IDENTIFIER = org.example.project;
          "OTHER_FLAG" = project;
          "__proto__" = project;
        };
      };
      APP = { isa = PBXNativeTarget; buildConfigurationList = T_LIST; name = App; };
      T_LIST = { isa = XCConfigurationList; buildConfigurations = (T_DEBUG); };
      T_DEBUG = {
        isa = XCBuildConfiguration;
        name = Debug;
        buildSettings = {
          "PRODUCT_BUNDLE_IDENTIFIER" = "org.example.target";
          OTHER_FLAG = target;
          __proto__ = target;
        };
      };
    };
  }`);
  const merged = buildSettings(graph, targets(graph)[0], "Debug");
  assert.equal(Object.getPrototypeOf(merged), null);
  assert.equal(
    pbxString(merged.PRODUCT_BUNDLE_IDENTIFIER),
    "org.example.target",
  );
  assert.equal(merged.OTHER_FLAG, "target");
  assert.equal(merged.__proto__, "target");
  assert.ok(Object.hasOwn(merged, "__proto__"));
  assert.deepEqual(Object.keys(graph.objects.get("P_DEBUG").buildSettings), [
    "PRODUCT_BUNDLE_IDENTIFIER",
    '"OTHER_FLAG"',
    '"__proto__"',
  ]);
  assert.deepEqual(Object.keys(graph.objects.get("T_DEBUG").buildSettings), [
    '"PRODUCT_BUNDLE_IDENTIFIER"',
    "OTHER_FLAG",
    "__proto__",
  ]);
});

test("pbxproj resolves quoted object ids and isa values without rewriting raw graph entries", () => {
  const graph = parsePbxproj(`{
    rootObject = "OBJ_1";
    objects = {
      "OBJ_1" = {
        isa = "PBXProject";
        buildConfigurationList = "OBJ_2";
        targets = ("OBJ_3");
        packageReferences = ("OBJ_6");
      };
      "OBJ_2" = { isa = "XCConfigurationList"; buildConfigurations = ("OBJ_4"); };
      "OBJ_3" = {
        isa = "PBXNativeTarget";
        name = "App";
        productType = "com.apple.product-type.application";
        buildConfigurationList = "OBJ_5";
        packageProductDependencies = ("OBJ_7");
      };
      "OBJ_4" = { isa = "XCBuildConfiguration"; name = "Debug"; buildSettings = { SDKROOT = iphoneos; }; };
      "OBJ_5" = { isa = "XCConfigurationList"; buildConfigurations = ("OBJ_8"); };
      "OBJ_6" = { isa = "XCRemoteSwiftPackageReference"; repositoryURL = "https://example.com/pkg"; };
      "OBJ_7" = { isa = "XCSwiftPackageProductDependency"; package = "OBJ_6"; productName = "Pkg"; };
      "OBJ_8" = {
        isa = "XCBuildConfiguration";
        name = "Debug";
        baseConfigurationReference = "OBJ_9";
        buildSettings = { SWIFT_VERSION = "6.0"; };
      };
      "OBJ_9" = { isa = "PBXFileReference"; path = "Debug.xcconfig"; sourceTree = "<group>"; };
    };
  }`);
  assert.equal(graph.root, graph.objects.get('"OBJ_1"'));
  assert.equal(graph.root.isa, '"PBXProject"');
  assert.deepEqual(targets(graph), [
    {
      id: "OBJ_3",
      isa: "PBXNativeTarget",
      name: "App",
      productType: "com.apple.product-type.application",
      packageProductDependencies: ["OBJ_7"],
    },
  ]);
  const [config] = buildConfigurations(graph, targets(graph)[0]);
  assert.equal(config.id, "OBJ_8");
  assert.equal(config.baseConfigurationReference, "OBJ_9");
  assert.equal(buildSettings(graph, "OBJ_3", "Debug").SDKROOT, "iphoneos");
  assert.equal(
    pbxString(buildSettings(graph, "OBJ_3", "Debug").SWIFT_VERSION),
    "6.0",
  );
  assert.deepEqual(swiftPackages(graph), [
    {
      id: "OBJ_6",
      kind: "remote",
      repositoryURL: "https://example.com/pkg",
      requirement: null,
    },
  ]);
  assert.deepEqual(packageProducts(graph), [
    { id: "OBJ_7", productName: "Pkg", packageId: "OBJ_6" },
  ]);
  assert.deepEqual(fileReferences(graph), [
    {
      id: "OBJ_9",
      name: "Debug.xcconfig",
      path: "Debug.xcconfig",
      sourceTree: "<group>",
    },
  ]);
});

test("pbxproj buildConfigurations exposes anchored synchronized folder base configurations", () => {
  const graph = parsePbxproj(`{
    rootObject = PROJECT;
    objects = {
      PROJECT = { isa = PBXProject; buildConfigurationList = LIST; targets = (); };
      FOLDER = { isa = PBXFileSystemSynchronizedRootGroup; path = Configs; sourceTree = "<group>"; };
      DIRECT = { isa = PBXFileReference; path = Direct.xcconfig; sourceTree = "<group>"; };
      LIST = { isa = XCConfigurationList; buildConfigurations = (ANCHORED, ANCHOR_ONLY); };
      ANCHORED = {
        isa = XCBuildConfiguration;
        name = Debug;
        baseConfigurationReferenceAnchor = FOLDER;
        baseConfigurationReferenceRelativePath = "sub/Debug.xcconfig";
        buildSettings = {};
      };
      ANCHOR_ONLY = {
        isa = XCBuildConfiguration;
        name = Release;
        baseConfigurationReferenceAnchor = DIRECT;
        buildSettings = {};
      };
    };
  }`);
  const [anchored, anchorOnly] = buildConfigurations(graph, graph.root);
  assert.ok(anchored.baseConfigurationReference);
  const file = fileReferences(graph).find(
    ({ id }) => id === anchored.baseConfigurationReference,
  );
  assert.deepEqual(file, {
    id: anchored.baseConfigurationReference,
    name: "Debug.xcconfig",
    path: "sub/Debug.xcconfig",
    sourceTree: "<group>",
  });
  assert.equal(anchorOnly.baseConfigurationReference, "DIRECT");
  assert.equal(
    graph.objects.get("ANCHORED").baseConfigurationReference,
    undefined,
  );
});

test("pbxproj rejects deeply nested input with invalid-project instead of RangeError", () => {
  assert.throws(
    () => parsePbxproj("(".repeat(100000)),
    (error) => {
      assert.ok(error instanceof XcodeProjectError);
      assert.equal(error.code, "invalid-project");
      return true;
    },
  );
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

test("raw value decoders handle OpenStep escapes and literal tabs while keeping raw tokens", () => {
  assert.equal(pbxString(5), "5");
  assert.equal(pbxString("  unquoted "), "unquoted");
  assert.equal(pbxString('"  literal  "'), "  literal  ");
  assert.equal(pbxString('"a\\nb\\tc\\"\\\\"'), 'a\nb\tc"\\');
  assert.equal(pbxString('"\\U0041\\U00e9\\UD83D\\UDE00"'), "Aé😀");
  assert.equal(pbxString('"\\101\\1022"'), "AB2");
  assert.equal(pbxString('"a\tb"'), "a\tb");
  assert.equal(pbxString(undefined), null);
  assert.deepEqual(pbxReferences(['"A"', {}, 1, " B "]), ["A", "1", "B"]);
  assert.deepEqual(pbxReferences("A"), []);
  for (const invalid of ['"no end', '"', '"abc\\"', '"a"b"']) {
    assert.throws(() => pbxString(invalid), {
      name: "XcodeProjectError",
      code: "invalid-project",
      message: /unreadable quoted value/,
    });
  }
  const graph = parsePbxproj(
    '{ rootObject = ROOT; objects = { ROOT = { isa = PBXProject; note = "\\U0041\\102\t"; }; }; }',
  );
  assert.equal(graph.root.note, '"\\U0041\\102\t"');
  assert.equal(pbxString(graph.root.note), "AB\t");
});
