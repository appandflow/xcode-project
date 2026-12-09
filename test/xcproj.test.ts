import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { test } from "node:test";
import {
  buildConfigurations,
  buildSettings,
  fileReferences,
  packageProducts,
  parseXcproj,
  pbxReferences,
  pbxString,
  swiftPackages,
  targets,
  XcodeProjectError,
} from "xcode-project";

const bundle = "Example.xcodeproj";
const parse = (source: string) => parseXcproj(source, bundle);

test("xcproj accepts Xcode comments and trailing commas outside strings", () => {
  const graph = parse(String.raw`{
    // Xcode project
    "default-configuration": "Debug",
    "configurations": [
      "Debug",
      { "name": "Release", "file": "Configs/Release.xcconfig" },
    ],
    "packages": [
      { "kind": "remote", "repository": "https://example.com/package", "version": { "version": "1.0.0" } },
    ],
    "files": [
      { "path": "Test.swift" },
      { "kind": "group", "path": "Configs", "children": [ { "path": "Release.xcconfig" }, ] },
    ],
    "targets": [
      {
        "name": "Test",
        "id": "APP",
        "product-type": "application",
        "build-settings": {
          "PRODUCT_BUNDLE_IDENTIFIER": "org.example.test",
          "SWIFT_VERSION[config=Debug]": "5.0",
          "SWIFT_VERSION": "6.0",
          "SWIFT_COMPILATION_MODE[config=Deb*]": "singlefile",
          "SWIFT_COMPILATION_MODE[config=Debug]": "wholemodule",
          "SWIFT_OPTIMIZATION_LEVEL[config=Debug]": "-Onone",
          "SWIFT_OPTIMIZATION_LEVEL[config=Release]": "-O", /* per configuration */
          "RAW": " /* keep */ \"quoted\" , } ",
        },
      },
      { "name": "Kit", "id": "KIT", "product-type": "framework" },
    ],
    "build-settings": { "SDKROOT[config=Debug]": "iphoneos", },
  }`);
  const [app, kit] = targets(graph);
  assert.ok(app && kit);
  assert.equal(app.id, "APP");
  assert.equal(app.productType, "com.apple.product-type.application");
  assert.equal(kit.productType, "com.apple.product-type.framework");
  assert.deepEqual(
    buildConfigurations(graph, app).map(({ name }) => name),
    ["Debug", "Release"],
  );
  const debug = buildSettings(graph, app, "Debug");
  const release = buildSettings(graph, app, "Release");
  assert.equal(debug.SDKROOT, "iphoneos");
  assert.equal(debug.SWIFT_VERSION, "6.0");
  assert.equal(debug.SWIFT_COMPILATION_MODE, "singlefile");
  assert.equal(debug.SWIFT_OPTIMIZATION_LEVEL, "-Onone");
  assert.equal(pbxString(debug.RAW), ' /* keep */ "quoted" , } ');
  assert.equal(release.SWIFT_OPTIMIZATION_LEVEL, "-O");
  assert.equal(release.SDKROOT, undefined);
  const [pkg] = swiftPackages(graph);
  assert.ok(pkg && pkg.kind === "remote");
  assert.deepEqual(pkg.requirement, {
    kind: "exactVersion",
    version: "1.0.0",
  });
  const [, releaseProject] = buildConfigurations(graph, graph.root);
  assert.ok(releaseProject?.baseConfigurationReference);
  assert.equal(
    graph.objects.get(releaseProject.baseConfigurationReference)?.path,
    "Release.xcconfig",
  );
});

test("xcproj conditions match each configuration without consuming sdk or arch conditions", () => {
  const graph = parse(`{
    "configurations": ["Debug", "Debug QA", "Release A", "QA", "A+B"],
    "build-settings": {
      "LEVEL[config=Debug QA]":"exact",
      "LEVEL[config=Debug*]":"wildcard",
      "LEVEL[config=Release ?]":"release",
      "PRIORITY[config=Debug]":"exact",
      "PRIORITY[config=*]":"wildcard",
      "PRIORITY":"unconditional",
      "FLAGS[sdk=iphoneos*][config=Debug*][arch=arm64]":["A","B"],
      "LITERAL[config=A+B]":"matched"
    },
    "targets": [{ "name": "Test", "build-settings": {"PRIORITY[config=Debug]":"target"} }]
  }`);
  const [target] = targets(graph);
  assert.ok(target);
  const setting = (name: string) => buildSettings(graph, target, name);
  assert.equal(setting("Debug").LEVEL, "wildcard");
  assert.equal(setting("Debug QA").LEVEL, "wildcard");
  assert.equal(setting("Release A").LEVEL, "release");
  assert.equal(setting("QA").LEVEL, undefined);
  assert.equal(setting("Debug").PRIORITY, "target");
  assert.equal(setting("Debug QA").PRIORITY, "unconditional");
  assert.deepEqual(setting("Debug QA")["FLAGS[sdk=iphoneos*][arch=arm64]"], [
    "A",
    "B",
  ]);
  assert.equal(
    setting("Release A")["FLAGS[sdk=iphoneos*][arch=arm64]"],
    undefined,
  );
  assert.equal(setting("A+B").LITERAL, "matched");
  assert.equal(
    buildSettings(graph, graph.root, "Debug").PRIORITY,
    "unconditional",
  );
});

test("xcproj glob handles empty stars and middle question marks without backtracking", () => {
  const graph = parse(`{
    "configurations": ["pre_a-b.c_tail", "pre_ab.c_tail", "abc", "ac", "abc.end"],
    "build-settings": {
      "X[config=pre**a?b.c**tail]":"yes",
      "Y[config=*?b?*]":"yes",
      "Z[config=*abc*end]":"yes",
      "ALL[config=**]":"yes"
    }
  }`);
  const settings = Object.fromEntries(
    buildConfigurations(graph, graph.root).map((config) => [
      config.name ?? "",
      { ...config.settings },
    ]),
  );
  assert.deepEqual(settings, {
    "pre_a-b.c_tail": { X: "yes", Y: "yes", ALL: "yes" },
    "pre_ab.c_tail": { Y: "yes", ALL: "yes" },
    abc: { Y: "yes", ALL: "yes" },
    ac: { ALL: "yes" },
    "abc.end": { Y: "yes", Z: "yes", ALL: "yes" },
  });
});

test("xcproj wildcard settings are fast on stacked stars", () => {
  const name = "a".repeat(28);
  const source = `{"configurations":[${JSON.stringify(name)}],"build-settings":{"X[config=*a*a*a*a*a*a*a*a*a*a*a*ab]":"NO","Y[config=*a*a*a*a*a*a*a*a*a*a*a*a]":"YES"}}`;
  const start = performance.now();
  for (let i = 0; i < 12; i++) {
    const graph = parse(source);
    assert.deepEqual(
      { ...buildConfigurations(graph, graph.root)[0]?.settings },
      { Y: "YES" },
    );
  }
  assert.ok(
    performance.now() - start < 1_500,
    "the parser should not backtrack over stacked stars",
  );
});

test("xcproj build setting condition parsing is linear on repeated [config= keys", () => {
  const key = "[config=".repeat(81_920);
  const source = `{"configurations":["Debug",""],"build-settings":{${JSON.stringify(key)}:"YES","EMPTY[config=]":"empty","FIRST[config=Debug][config=Release]":"first","UNCLOSED[config=Debug":"raw"}}`;
  const start = performance.now();
  const graph = parse(source);
  const elapsed = performance.now() - start;
  assert.ok(
    elapsed < 1_000,
    `expected linear parse time, took ${elapsed.toFixed(1)} ms`,
  );
  const debug = buildSettings(graph, graph.root, "Debug");
  assert.equal(debug[key], "YES");
  assert.equal(debug.EMPTY, undefined);
  assert.equal(debug["FIRST[config=Release]"], "first");
  assert.equal(debug["UNCLOSED[config=Debug"], "raw");
  assert.equal(buildSettings(graph, graph.root, "").EMPTY, "empty");
});

test("xcproj reserves document ids before allocating and gives targets priority", () => {
  const graph = parse(`{
    "id": "xcproj:0",
    "configuration-list-debug-id": "xcproj:5",
    "configurations": [{"name": "Debug", "id": "xcproj:3", "file": "id:APP"}],
    "files": [
      {"id": "APP", "path": "Base.xcconfig"},
      {"id": "xcproj:1", "path": "Claimed.swift"},
      {"path": "Generated.swift"}
    ],
    "targets": [
      {"id": "APP", "name": "Example", "product-type": "application", "package-product-members": [
        {"id": "xcproj:2", "product-name": "BuiltIn"}
      ]},
      {"id": "xcproj:4", "name": "Secondary"}
    ]
  }`);
  const [app, secondary] = targets(graph);
  assert.ok(app && secondary);
  assert.equal(app.id, "APP");
  assert.equal(secondary.id, "xcproj:4");
  assert.equal(graph.objects.get("xcproj:0"), graph.root);
  assert.equal(graph.objects.get("APP")?.isa, "PBXNativeTarget");
  assert.equal(graph.objects.get("xcproj:1")?.path, "Claimed.swift");
  assert.equal(graph.objects.get("xcproj:2")?.productName, "BuiltIn");
  assert.equal(graph.objects.get("xcproj:3")?.name, "Debug");
  assert.equal(graph.objects.get("xcproj:5")?.isa, "XCConfigurationList");
  const [base] = fileReferences(graph).filter(
    ({ name }) => name === "Base.xcconfig",
  );
  assert.ok(base);
  assert.notEqual(base.id, app.id);
  assert.equal(
    buildConfigurations(graph, graph.root)[0]?.baseConfigurationReference,
    base.id,
  );
  assert.ok(
    pbxReferences(
      graph.objects.get(String(graph.root.mainGroup))?.children,
    ).includes(base.id),
  );
  assert.deepEqual(app.packageProductDependencies, ["xcproj:2"]);
});

test("xcproj settings keep __proto__ as a JSON-comparable own key", () => {
  const graph = parse(`{
    "configurations":["Debug","Release"],
    "build-settings":{"__proto__":"project"},
    "targets":[{"name":"Test","build-settings":{"__proto__[config=Debug]":["target"]}}]
  }`);
  const [target] = targets(graph);
  assert.ok(target);
  const [firstConfig] = buildConfigurations(graph, target);
  assert.ok(firstConfig);
  const { settings } = firstConfig;
  assert.equal(Object.getPrototypeOf(settings), null);
  assert.ok(Object.hasOwn(settings, "__proto__"));
  assert.equal(JSON.stringify(settings), '{"__proto__":["target"]}');
  const debug = buildSettings(graph, target, "Debug");
  assert.equal(Object.getPrototypeOf(debug), null);
  assert.ok(Object.hasOwn(debug, "__proto__"));
  assert.deepEqual(debug["__proto__"], ["target"]);
  assert.equal(buildSettings(graph, target, "Release")["__proto__"], "project");
});

test("xcproj maps bare path bases and represents xcconfig references and anchors without inventing files", () => {
  const graph = parse(`{
    "configurations": [
      {"name": "Debug", "file": ["Root", {"name":"A/B"}, "Debug.xcconfig"]},
      {"name": "Release", "file": null},
      {"name": "Test", "file": {"anchor":"id:FOLDER", "relative-path":"sub/Test.xcconfig"}},
      {"name": "ArrayPath", "file": {"anchor":"id:FOLDER", "relative-path":["sub", {"name":"Array.xcconfig"}]}},
      {"name": "Missing", "file": "Not Here"},
      {"name": "Ambiguous", "file": "Duplicate"},
      {"name": "MissingAnchor", "file": {"anchor":"id:NOPE", "relative-path":"sub/No.xcconfig"}}
    ],
    "files": [
      {"kind":"group","name":"Root","path":"<PROJECT>","children":[
        {"kind":"group","name":"A/B","children":[{"path":"Debug.xcconfig"}]}
      ]},
      {"kind":"folder","id":"FOLDER","path":"<USER:MY_ROOT>"},
      {"kind":"folder","id":"SDK","path":"<SDK>/include"},
      {"kind":"group","id":"DEV","path":"<DEVELOPER>"},
      {"name":"Duplicate"},
      {"name":"Duplicate"}
    ],
    "targets": [{"id":"APP","name":"Test","full-product-type":"org.example.custom","specialized-configurations":[
      {"name":"Debug","file":null}
    ]}, {"id":"AGG","kind":"aggregate","name":"Group"}, {"id":"LEGACY","kind":"external-build-system","name":"External"}]
  }`);
  const [projectGroup] = pbxReferences(
    graph.objects.get(String(graph.root.mainGroup))?.children,
  );
  assert.ok(projectGroup);
  assert.equal(graph.objects.get(projectGroup)?.sourceTree, "SOURCE_ROOT");
  assert.equal(graph.objects.get(projectGroup)?.path, undefined);
  assert.equal(graph.objects.get("FOLDER")?.sourceTree, "MY_ROOT");
  assert.equal(graph.objects.get("FOLDER")?.path, undefined);
  assert.equal(graph.objects.get("SDK")?.sourceTree, "SDKROOT");
  assert.equal(graph.objects.get("SDK")?.path, "include");
  assert.equal(graph.objects.get("DEV")?.sourceTree, "DEVELOPER_DIR");
  const [debug, release, config, arrayPath, missing, ambiguous, missingAnchor] =
    buildConfigurations(graph, graph.root);
  assert.ok(
    debug &&
      release &&
      config &&
      arrayPath &&
      missing &&
      ambiguous &&
      missingAnchor,
  );
  assert.ok(debug.baseConfigurationReference);
  assert.equal(
    graph.objects.get(debug.baseConfigurationReference)?.path,
    "Debug.xcconfig",
  );
  assert.equal(debug.baseConfigurationAnchor, null);
  assert.equal(debug.baseConfigurationRelativePath, null);
  assert.equal(release.baseConfigurationReference, null);
  assert.equal(release.baseConfigurationAnchor, null);
  assert.equal(release.baseConfigurationRelativePath, null);
  assert.equal(config.baseConfigurationReference, null);
  assert.equal(config.baseConfigurationAnchor, "FOLDER");
  assert.equal(config.baseConfigurationRelativePath, "sub/Test.xcconfig");
  assert.equal(
    graph.objects.get(config.id)?.baseConfigurationReference,
    undefined,
  );
  assert.equal(
    graph.objects.get(config.id)?.baseConfigurationReferenceAnchor,
    "FOLDER",
  );
  assert.equal(
    graph.objects.get(config.id)?.baseConfigurationReferenceRelativePath,
    "sub/Test.xcconfig",
  );
  assert.equal(graph.objects.get("FOLDER")?.children, undefined);
  assert.equal(arrayPath.baseConfigurationReference, null);
  assert.equal(arrayPath.baseConfigurationAnchor, "FOLDER");
  assert.equal(arrayPath.baseConfigurationRelativePath, "sub/Array.xcconfig");
  for (const unresolved of [missing, ambiguous, missingAnchor]) {
    assert.equal(unresolved.baseConfigurationReference, null);
    assert.equal(unresolved.baseConfigurationAnchor, null);
    assert.equal(unresolved.baseConfigurationRelativePath, null);
  }
  const [app, agg, legacy] = targets(graph);
  assert.ok(app && agg && legacy);
  assert.equal(
    buildConfigurations(graph, app)[0]?.baseConfigurationReference,
    null,
  );
  assert.equal(app.productType, "org.example.custom");
  assert.equal(agg.isa, "PBXAggregateTarget");
  assert.equal(legacy.isa, "PBXLegacyTarget");
});

test("xcproj emits a separate product dependency for each member of an implicit package", () => {
  const graph = parse(
    `{"targets":[{"name":"Test","package-product-members":[{"product-name":"A"},{"product-name":"A"}]}]}`,
  );
  assert.deepEqual(swiftPackages(graph), []);
  const products = packageProducts(graph);
  assert.deepEqual(
    products.map(({ productName, packageId }) => [productName, packageId]),
    [
      ["A", null],
      ["A", null],
    ],
  );
  assert.deepEqual(
    targets(graph)[0]?.packageProductDependencies,
    products.map(({ id }) => id),
  );
  assert.notEqual(products[0]?.id, products[1]?.id);
});

for (const source of [
  "null",
  "[]",
  '""',
  "42",
  '{"files": [ }',
  '{"files": /* open',
  '{"files": [1/* gap */2]}',
  '{"files": [,]}',
  "{files: []}",
]) {
  test(`xcproj rejects ${JSON.stringify(source)} with a repair remedy`, () => {
    assert.throws(
      () => parse(source),
      (error) => {
        assert.ok(error instanceof XcodeProjectError);
        assert.equal(error.code, "invalid-project");
        assert.match(
          error.message,
          /Cannot parse Example\.xcodeproj.*project\.xcproj/,
        );
        assert.match(error.remedy, /save it/);
        assert.equal(error.unsupported, false);
        return true;
      },
    );
  });
}

test("xcproj rejects unknown required capabilities as unsupported", () => {
  assert.throws(
    () =>
      parse(
        '{"required-capabilities":["future file nodes","future settings"]}',
      ),
    (error) => {
      assert.ok(error instanceof XcodeProjectError);
      assert.equal(error.code, "unsupported");
      assert.match(
        error.message,
        /requires future file nodes, future settings/,
      );
      assert.match(error.remedy, /cannot read this project format/);
      assert.equal(error.unsupported, true);
      return true;
    },
  );
});

test("xcproj rejects deeply nested file children with invalid-project instead of RangeError", () => {
  const depth = 20000;
  const source = `{"files":[${'{"children":['.repeat(depth)}{}${"}]}".repeat(depth)}]}`;
  assert.throws(
    () => parse(source),
    (error) => {
      assert.ok(error instanceof XcodeProjectError);
      assert.equal(error.code, "invalid-project");
      return true;
    },
  );
});

test("xcproj maps target package dependencies such as build tool plugins", () => {
  const graph = parse(`{
    "packages": [
      { "id": "PKG", "kind": "remote", "repository": "https://example.com/lint-tools.git" }
    ],
    "targets": [
      { "id": "LIB", "name": "Lib" },
      {
        "id": "APP",
        "name": "App",
        "dependencies": [
          "LIB",
          { "target": "LIB", "platforms": ["ios"] },
          {
            "id": "PLUGIN_DEP",
            "kind": "package",
            "package": "lint-tools",
            "product-name": "LintPlugin",
            "product-type": "build-tool-plugin"
          }
        ]
      }
    ]
  }`);
  const app = targets(graph).find(({ id }) => id === "APP");
  assert.ok(app);
  assert.deepEqual(app.packageProductDependencies, ["PLUGIN_DEP"]);
  assert.equal(
    graph.objects.get("PLUGIN_DEP")?.isa,
    "XCSwiftPackageProductDependency",
  );
  assert.deepEqual(packageProducts(graph), [
    { id: "PLUGIN_DEP", productName: "plugin:LintPlugin", packageId: "PKG" },
  ]);
});

test("xcproj keeps packageId null when a product does not identify its package", () => {
  const graph = parse(`{
    "packages": [
      { "id": "LOCAL", "kind": "local", "path": "Packages/Shared" }
    ],
    "targets": [
      {
        "name": "App",
        "package-product-members": [
          { "id": "PROD", "product-name": "Shared" }
        ]
      }
    ]
  }`);
  assert.deepEqual(packageProducts(graph), [
    { id: "PROD", productName: "Shared", packageId: null },
  ]);
});

test("xcproj maps imported-products to synthetic PBXReferenceProxy entries in fileReferences", () => {
  const graph = parse(`{
    "imported-products": [
      { "project": "Sub.xcodeproj", "product-id": "REMOTE_1", "path": "SubKit.framework", "type": "wrapper.framework" },
      { "project": "Other.xcodeproj", "product-id": "REMOTE_2", "name": "Core", "path": "libCore.a", "type": "archive.ar" },
      { "project": "Third.xcodeproj", "product-id": "REMOTE_3", "name": "NameOnly.framework", "type": "wrapper.framework" }
    ]
  }`);
  const refs = fileReferences(graph);
  assert.equal(refs.length, 3);
  for (const remoteId of ["REMOTE_1", "REMOTE_2", "REMOTE_3"])
    assert.equal(graph.objects.has(remoteId), false);
  for (const ref of refs) {
    assert.match(ref.id, /^xcproj:/);
    assert.equal(graph.objects.get(ref.id)?.isa, "PBXReferenceProxy");
  }
  assert.equal(graph.objects.get(refs[0]!.id)?.fileType, "wrapper.framework");
  assert.equal(graph.objects.get(refs[1]!.id)?.fileType, "archive.ar");
  assert.equal(graph.objects.get(refs[2]!.id)?.fileType, "wrapper.framework");
  assert.deepEqual(
    refs.map(({ id: _id, ...entry }) => entry),
    [
      {
        name: "SubKit.framework",
        path: "SubKit.framework",
        sourceTree: "BUILT_PRODUCTS_DIR",
      },
      {
        name: "Core",
        path: "libCore.a",
        sourceTree: "BUILT_PRODUCTS_DIR",
      },
      {
        name: "NameOnly.framework",
        path: "NameOnly.framework",
        sourceTree: "BUILT_PRODUCTS_DIR",
      },
    ],
  );
});

test("xcproj preserves anchor without relative-path on XCBuildConfiguration", () => {
  const graph = parse(`{
    "files": [
      { "id": "BASE_CFG", "path": "Base.xcconfig" }
    ],
    "configurations": [
      { "name": "Debug", "file": { "anchor": "id:BASE_CFG" } },
      { "name": "Release", "file": { "anchor": "id:BASE_CFG", "relative-path": "" } }
    ]
  }`);
  const [debug, release] = buildConfigurations(graph, graph.root);
  assert.ok(debug && release);
  assert.equal(debug.baseConfigurationReference, null);
  assert.equal(debug.baseConfigurationAnchor, "BASE_CFG");
  assert.equal(debug.baseConfigurationRelativePath, null);
  assert.equal(release.baseConfigurationReference, null);
  assert.equal(release.baseConfigurationAnchor, "BASE_CFG");
  assert.equal(release.baseConfigurationRelativePath, null);
  assert.equal(graph.objects.get("BASE_CFG")?.children, undefined);
  assert.equal(fileReferences(graph).length, 1);
});

test("xcproj resolves scp-style package repository URLs by splitting on / and :", () => {
  const graph = parse(`{
    "packages": [
      { "id": "OWNER_REPO", "kind": "remote", "repository": "git@github.com:owner/repo.git" },
      { "id": "SOLO_REPO", "kind": "remote", "repository": "git@example.com:solo.git" }
    ],
    "targets": [
      {
        "name": "App",
        "package-product-members": [
          { "id": "P1", "package": "repo", "product-name": "RepoLib" },
          { "id": "P2", "package": "solo", "product-name": "SoloLib" }
        ]
      }
    ]
  }`);
  assert.deepEqual(packageProducts(graph), [
    { id: "P1", productName: "RepoLib", packageId: "OWNER_REPO" },
    { id: "P2", productName: "SoloLib", packageId: "SOLO_REPO" },
  ]);
});
