import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { basename, join, posix, relative } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  buildConfigurations,
  buildSettings,
  fileReferences,
  packageProducts,
  pbxReferences,
  pbxString,
  readProject,
  readSchemes,
  readWorkspace,
  swiftPackages,
  targets,
} from "xcode-project";

const fixtures = fileURLToPath(new URL("./fixtures/", import.meta.url));
const app = "com.apple.product-type.application";

function readOracle(fixture, name) {
  return JSON.parse(
    readFileSync(join(fixtures, fixture, "oracle", `${name}.json`), "utf8"),
  );
}

function decoded(settings) {
  return Object.fromEntries(
    Object.entries(settings).map(([key, value]) => [
      pbxString(key),
      Array.isArray(value) ? pbxReferences(value) : pbxString(value),
    ]),
  );
}

function facts(project) {
  const files = fileReferences(project);
  const packages = swiftPackages(project);
  const products = packageProducts(project).map(
    ({ id, productName, packageId }) => {
      const source = packages.find(({ id }) => id === packageId);
      if (packageId !== null) assert.ok(source);
      return {
        id,
        productName,
        package:
          source?.kind === "remote"
            ? source.repositoryURL
            : (source?.relativePath ?? null),
      };
    },
  );
  const configurationFacts = (owner) =>
    buildConfigurations(project, owner).map(
      ({ id, name, settings, baseConfigurationReference }) => {
        assert.equal(project.objects.get(id).isa, "XCBuildConfiguration");
        const base = files.find(({ id }) => id === baseConfigurationReference);
        if (baseConfigurationReference) assert.ok(base);
        return { name, settings: decoded(settings), base: base?.path ?? null };
      },
    );
  return {
    configurations: configurationFacts(project.root),
    targets: targets(project).map(
      ({ id, packageProductDependencies, ...target }) => ({
        ...target,
        configurations: configurationFacts(id).map((config) => ({
          ...config,
          merged: decoded(buildSettings(project, id, config.name)),
        })),
        products: packageProductDependencies.map((id) => {
          const dependency = products.find((product) => product.id === id);
          assert.ok(dependency);
          return dependency.productName;
        }),
      }),
    ),
    packages: packages.map(({ id, ...entry }) => entry),
    products: products.map(({ id, ...product }) => product),
    files: files
      .map(({ id, ...file }) => file)
      .sort((a, b) => a.path.localeCompare(b.path)),
    schemes: readSchemes(project).map(
      ({ name, path, buildable, buildScripts }) => ({
        name,
        file: basename(path),
        buildable,
        buildScripts,
      }),
    ),
  };
}

for (const [fixture, name, productTypes] of [
  ["rn-bare", "HelloWorld", [app]],
  [
    "packages",
    "Packages",
    [
      app,
      "com.apple.product-type.app-extension",
      "com.apple.product-type.framework",
      "com.apple.product-type.bundle.unit-test",
    ],
  ],
]) {
  test(`${fixture} format twins expose equivalent facts for every accessor`, () => {
    const { project: oracle } = readOracle(fixture, "list");
    assert.equal(oracle.name, name);
    const results = [];
    for (const format of ["pbxproj", "xcproj"]) {
      const folder = join(fixtures, fixture, format);
      const project = readProject(folder);
      const info = facts(project);
      assert.equal(project.format, format);
      assert.equal(basename(project.path), `${name}.xcodeproj`);
      assert.equal(
        relative(project.directory, project.path),
        basename(project.path),
      );
      assert.deepEqual(
        info.configurations.map(({ name }) => name),
        oracle.configurations,
      );
      assert.deepEqual(
        info.targets.map(({ name }) => name),
        oracle.targets,
      );
      assert.deepEqual(
        info.targets.map(({ productType }) => productType),
        productTypes,
      );
      const sharedDir = join(project.path, "xcshareddata", "xcschemes");
      const sharedNames = readdirSync(sharedDir)
        .map((name) => basename(name, ".xcscheme"))
        .sort();
      assert.deepEqual(
        info.schemes.map(({ name }) => name),
        [...new Set(oracle.schemes)]
          .filter((name) => sharedNames.includes(name))
          .sort(),
      );
      assert.deepEqual(
        info.schemes.map(({ name }) => name),
        sharedNames,
      );
      for (const { buildable } of info.schemes) {
        assert.equal(
          targets(project).find(({ id }) => id === buildable.targetId).name,
          buildable.targetName,
        );
      }
      const workspace = readWorkspace(
        join(project.path, "project.xcworkspace"),
      );
      assert.deepEqual(
        workspace.projects.map((path) => relative(project.directory, path)),
        [basename(project.path)],
      );
      assert.equal(workspace.packages, false);
      results.push(info);
    }
    if (fixture === "packages") {
      // packages/xcproj omits the package identity on LocalPackage, so packageId stays null.
      assert.deepEqual(
        results.map(({ products }) => products),
        [
          [
            {
              productName: "ArgumentParser",
              package: "https://github.com/apple/swift-argument-parser",
            },
            {
              productName: "ArgumentParser",
              package: "https://github.com/apple/swift-argument-parser",
            },
            { productName: "LocalPackage", package: "LocalPackage" },
          ],
          [
            {
              productName: "ArgumentParser",
              package: "https://github.com/apple/swift-argument-parser",
            },
            {
              productName: "ArgumentParser",
              package: "https://github.com/apple/swift-argument-parser",
            },
            { productName: "LocalPackage", package: null },
          ],
        ],
      );
      assert.deepEqual(
        { ...results[0], products: [] },
        { ...results[1], products: [] },
      );
    } else {
      assert.deepEqual(results[0], results[1]);
    }

    const [info] = results;
    for (const { name, buildable } of info.schemes) {
      const target = info.targets.find(
        ({ name }) => name === buildable.targetName,
      );
      for (const { name: config, merged } of target.configurations) {
        const [snapshot] = readOracle(fixture, `${name}-${config}`);
        assert.equal(snapshot.target, target.name);
        assert.equal(merged.SDKROOT, snapshot.buildSettings.PLATFORM_NAME);
        if (merged.SWIFT_OPTIMIZATION_LEVEL) {
          assert.equal(
            merged.SWIFT_OPTIMIZATION_LEVEL,
            snapshot.buildSettings.SWIFT_OPTIMIZATION_LEVEL,
          );
        }
      }
    }
    if (fixture === "packages") {
      assert.deepEqual(info.packages, [
        {
          kind: "remote",
          repositoryURL: "https://github.com/apple/swift-argument-parser",
          requirement: {
            kind: "upToNextMajorVersion",
            minimumVersion: "1.0.0",
          },
        },
        { kind: "local", relativePath: "LocalPackage" },
      ]);
      assert.deepEqual(
        info.targets.map(({ products }) => products),
        [["ArgumentParser"], ["ArgumentParser"], ["LocalPackage"], []],
      );
    } else {
      assert.deepEqual(info.packages, []);
      assert.equal(
        info.targets[0].configurations[0].merged.SWIFT_VERSION,
        "5.0",
      );
      assert.equal(
        posix.basename(info.targets[0].configurations[0].base),
        "Pods-HelloWorld.debug.xcconfig",
      );
    }
  });
}

test("Showcase exposes its implicit package product without project-level packages", () => {
  const project = readProject(
    join(fixtures, "showcase-xcproj", "Showcase.xcodeproj"),
  );
  assert.equal(project.format, "xcproj");
  const [target] = targets(project);
  assert.equal(target.name, "Showcase");
  assert.equal(target.productType, app);
  assert.deepEqual(
    buildConfigurations(project, target).map(({ name }) => name),
    ["Debug", "Release"],
  );
  assert.equal(buildSettings(project, target, "Release").SWIFT_VERSION, "6.0");
  assert.equal(buildSettings(project, target, "Debug").ENABLE_PREVIEWS, "YES");
  assert.deepEqual(swiftPackages(project), []);
  const [product] = packageProducts(project);
  assert.equal(product.productName, "SwiftUIIntrospect");
  assert.equal(product.packageId, null);
  assert.deepEqual(target.packageProductDependencies, [product.id]);
  assert.equal(
    project.objects.get(product.id).isa,
    "XCSwiftPackageProductDependency",
  );
  const [scheme] = readSchemes(project);
  assert.equal(scheme.name, "Showcase");
  assert.equal(scheme.buildable.targetId, target.id);
  assert.equal(scheme.buildScripts, false);
});
