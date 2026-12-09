# xcode-project

Read Xcode projects without running Xcode. Both `project.pbxproj` and the Xcode 27 JSON `project.xcproj` format use the same object model.

Written in TypeScript with bundled type declarations, read-only ESM, and no runtime dependencies. Requires Node.js 20.19.4 or later in the 20.x line, or Node.js 22.12.0 or later.

```sh
npm install xcode-project
```

## Read a project

```js
import { buildSettings, pbxString, readProject, targets } from "xcode-project";

const project = readProject("./Example.xcodeproj");

for (const target of targets(project)) {
  const debug = buildSettings(project, target, "Debug");
  console.log(
    target.name,
    target.productType,
    pbxString(debug.PRODUCT_BUNDLE_IDENTIFIER),
  );
}
```

`readProject(path)` also accepts either project definition file or a folder containing exactly one `.xcodeproj`. Having both definitions in one bundle is an error. The result includes the `format`, the real paths of the bundle (`path`) and its parent (`directory`), the `root` PBXProject object, and an `objects` map keyed by object ID.

Use `parsePbxproj(source)` or `parseXcproj(source, bundleName)` for strings. Both return `{ root, objects }`. The JSON parser accepts the syntax Xcode writes, including comments and trailing commas. It is not a general JSON5 parser.

## Inspect the model

- `targets(project)` lists native, aggregate, and external build system targets. Includes the ID, name, product type, and package product dependency IDs.
- `buildConfigurations(project, owner)` lists configurations for the project root or a target. Pass a target from `targets()`, a graph object, or its ID. Each configuration includes its raw settings and any base configuration reference or anchor.
- `buildSettings(project, target, configuration)` overlays inline target settings on inline project settings. For JSON projects it applies `[config=...]` conditions, including `*` and `?`. It leaves other conditions and variables unresolved and does not read `.xcconfig` files.
- `swiftPackages(project)` lists local paths and remote repositories with version requirements. `packageProducts(project)` lists product dependencies, including those declared without a project-level package entry. A product's `packageId` is `null` when its package is not known.
- `fileReferences(project)` lists file references with their stored path and source tree. It does not resolve source trees or walk the filesystem.

The raw graph preserves pbxproj object order and spelling, including quotes. Use `pbxString(value)` to decode one value or `pbxReferences(value)` to decode an array of reference strings. The JSON reader synthesizes IDs where needed. It maps the file tree, targets, configurations, and package references, but does not translate build phases or rules into PBX objects.

## Read a workspace or shared schemes

```js
import { readSchemes, readWorkspace } from "xcode-project";

const workspace = "./Example.xcworkspace";
console.log(readWorkspace(workspace));

for (const { name, buildable, buildScripts } of readSchemes(workspace)) {
  console.log(name, buildable?.targetName, buildScripts);
}
```

`readWorkspace(path)` accepts a workspace bundle or its `contents.xcworkspacedata`. It returns `projects` (resolved project paths) and `packages` (whether the workspace references a directory containing `Package.swift`).

`readSchemes(path)` reads shared scheme files from a project or workspace and its referenced projects. Each result has a name, path, a buildable reference, and a flag for execution actions anywhere in the scheme. `buildable.source` tells where the reference came from, checked in order: `"launch"` for a `LaunchAction` `BuildableProductRunnable`, `"remote"` for a `LaunchAction` `RemoteRunnable`, or `"build"` for the first `BuildAction` entry. It does not select a scheme or generate automatic schemes.

## Errors

Reader and parser errors use `XcodeProjectError`. Check its `code` and `remedy`. For JSON projects that require an unknown capability, `unsupported` is `true`.

## Changelog

### 0.1.1

- `readSchemes` reports `source` `"remote"` for a `RemoteRunnable` launch reference.

### 0.1.0

- Read NeXTSTEP `project.pbxproj` and Xcode 27 JSON `project.xcproj` through one model.
- Read Swift package products even when the JSON project has no top-level packages array. https://github.com/appandflow/stim/issues/7179
- Avoid wildcard backtracking, preserve target IDs when they collide, and retain `__proto__` as an own build setting. https://github.com/appandflow/stim/issues/7180
- Support `require(esm)` via the `default` export condition, map missing paths to `not-found`, guard deep nesting, decode OpenStep escapes and quoted pbxproj IDs/keys, normalize anchored base configurations, map xcproj package dependencies and `imported-products`, realpath existing workspace projects, and report `buildable.source` and any scheme `ExecutionAction` in `readSchemes`.
