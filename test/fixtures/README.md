# Xcode project fixtures

- `rn-bare` contains `HelloWorld.xcodeproj` from the [React Native community template](https://github.com/react-native-community/template), npm release `@react-native-community/template@0.89.0` (MIT, [license](rn-bare/LICENSE)). The shared scheme is unchanged. A self-referencing workspace was added because the template ships without one. The Podfile, app sources, and Pods are not needed to read the project and are omitted.
- `packages` is a hand-written synthetic project under this repo's MIT license. It has an app, an app extension, a framework, and a unit test target. The app and extension link `ArgumentParser` from one remote package with an up-to-next-major requirement starting at `1.0.0`. The framework links the sibling `LocalPackage`. The app and framework each have a shared scheme, and Debug and Release have different Swift build settings. This fixture is for inspection, not building.
- `showcase-xcproj` is an Xcode-written project copied from [siteline/swiftui-introspect at ddf684942927ff2768b08b7124ee101311411327](https://github.com/siteline/swiftui-introspect/tree/ddf684942927ff2768b08b7124ee101311411327/Examples/Showcase/Showcase.xcodeproj) (MIT, [license](showcase-xcproj/LICENSE)). It has a target with `package-product-members` and no top-level `packages` array. The project, shared scheme, and workspace are unchanged. This fixture has no oracle because offline package resolution is not required for it.

## Regenerate the format twins

The `pbxproj/` copies are the input. Xcode 27.1 can read both formats but cannot write `project.xcproj`, so the Swift tool uses the experimental encoder in [Tuist XcodeProj 9.17.8](https://github.com/tuist/XcodeProj/releases/tag/9.17.8) (MIT). It writes only `project.xcproj`. If the workspace, schemes, or local package change, copy those changes to the twin as well.

From the repo root on macOS:

```sh
swift build --package-path scripts/fixtures
scripts/fixtures/.build/debug/gen to-xcproj \
  test/fixtures/rn-bare/pbxproj/HelloWorld.xcodeproj \
  test/fixtures/rn-bare/xcproj/HelloWorld.xcodeproj
scripts/fixtures/.build/debug/gen to-xcproj \
  test/fixtures/packages/pbxproj/Packages.xcodeproj \
  test/fixtures/packages/xcproj/Packages.xcodeproj
```

## Verify or refresh the oracle

Use Node 22 and Xcode 27.1 (the snapshots were taken with build `27A9275` and the iOS 27.1 SDK). From the repo root:

```sh
node scripts/fixtures/verify-oracle.mjs
node scripts/fixtures/verify-oracle.mjs --write
```

The script runs `xcodebuild -list -json` and `xcodebuild -showBuildSettings -json` on both forms. It queries both configurations for each shared scheme with a generic iOS destination. For `packages`, it sets Xcode's `COMPILER_DISABLE_SWIFT` environment switch so Xcode inspects the project without resolving packages. It runs no builds.

The snapshots retain the JSON structure and build settings, with object keys sorted. Paths are relative to named roots such as `<PROJECT>` and `<XCODE>`, and account values and host macOS version metadata are replaced with placeholders. The script compares both forms before writing a fixture's oracle and prints a unified diff on mismatch.
