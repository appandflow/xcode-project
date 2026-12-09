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
  type BuildSettings,
  type ConfigurationOwner,
  type Project,
} from "xcode-project";

const fixturesDir = fileURLToPath(
  new URL("../test/fixtures/", import.meta.url),
);
const fixturePath = (...parts: string[]): string => join(fixturesDir, ...parts);
const app = "com.apple.product-type.application";

interface ListOracle {
  project: {
    name: string;
    configurations: string[];
    targets: string[];
    schemes: string[];
  };
}

interface BuildSettingsSnapshot {
  target: string;
  buildSettings: Record<string, string>;
}

function readOracle<T>(fixture: string, name: string): T {
  return JSON.parse(
    readFileSync(fixturePath(fixture, "oracle", `${name}.json`), "utf8"),
  ) as T;
}

function decoded(
  settings: BuildSettings,
): Record<string, string | string[] | null> {
  return Object.fromEntries(
    Object.entries(settings).map(([key, value]) => [
      pbxString(key) ?? key,
      Array.isArray(value) ? pbxReferences(value) : pbxString(value),
    ]),
  );
}

function facts(project: Project) {
  const files = fileReferences(project);
  const packages = swiftPackages(project);
  const products = packageProducts(project).map(
    ({ id, productName, packageId }) => {
      const source = packages.find(({ id: pkgId }) => pkgId === packageId);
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
  const configurationFacts = (owner: ConfigurationOwner) =>
    buildConfigurations(project, owner).map(
      ({
        id,
        name,
        settings,
        baseConfigurationReference,
        baseConfigurationAnchor,
        baseConfigurationRelativePath,
      }) => {
        const entry = project.objects.get(id);
        assert.ok(entry);
        assert.equal(entry.isa, "XCBuildConfiguration");
        const base = files.find(
          ({ id: fileId }) => fileId === baseConfigurationReference,
        );
        if (baseConfigurationReference) assert.ok(base);
        return {
          name,
          settings: decoded(settings),
          base: base?.path ?? null,
          anchor: baseConfigurationAnchor,
          relativePath: baseConfigurationRelativePath,
        };
      },
    );
  return {
    configurations: configurationFacts(project.root),
    targets: targets(project).map(
      ({ id, packageProductDependencies, ...target }) => ({
        ...target,
        configurations: configurationFacts(id).map((config) => {
          assert.ok(config.name !== null);
          return {
            ...config,
            merged: decoded(buildSettings(project, id, config.name)),
          };
        }),
        products: packageProductDependencies.map((depId) => {
          const dependency = products.find((product) => product.id === depId);
          assert.ok(dependency);
          return dependency.productName;
        }),
      }),
    ),
    packages: packages.map(({ id: _id, ...entry }) => entry),
    products: products.map(({ id: _id, ...product }) => product),
    files: files
      .map(({ id: _id, ...file }) => file)
      .sort((a, b) => (a.path ?? "").localeCompare(b.path ?? "")),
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

const CASES: ReadonlyArray<readonly [string, string, string[]]> = [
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
];

for (const [fixture, name, productTypes] of CASES) {
  test(`${fixture} format twins expose equivalent facts for every accessor`, () => {
    const { project: oracle } = readOracle<ListOracle>(fixture, "list");
    assert.equal(oracle.name, name);
    const results: Array<ReturnType<typeof facts>> = [];
    for (const format of ["pbxproj", "xcproj"] as const) {
      const folder = fixturePath(fixture, format);
      const project = readProject(folder);
      const info = facts(project);
      assert.equal(project.format, format);
      assert.equal(basename(project.path), `${name}.xcodeproj`);
      assert.equal(
        relative(project.directory, project.path),
        basename(project.path),
      );
      assert.deepEqual(
        info.configurations.map(({ name: configName }) => configName),
        oracle.configurations,
      );
      assert.deepEqual(
        info.targets.map(({ name: targetName }) => targetName),
        oracle.targets,
      );
      assert.deepEqual(
        info.targets.map(({ productType }) => productType),
        productTypes,
      );
      const sharedDir = join(project.path, "xcshareddata", "xcschemes");
      const sharedNames = readdirSync(sharedDir)
        .map((fileName) => basename(fileName, ".xcscheme"))
        .sort();
      assert.deepEqual(
        info.schemes.map(({ name: schemeName }) => schemeName),
        [...new Set(oracle.schemes)]
          .filter((schemeName) => sharedNames.includes(schemeName))
          .sort(),
      );
      assert.deepEqual(
        info.schemes.map(({ name: schemeName }) => schemeName),
        sharedNames,
      );
      for (const { buildable } of info.schemes) {
        assert.ok(buildable);
        const found = targets(project).find(
          ({ id }) => id === buildable.targetId,
        );
        assert.ok(found);
        assert.equal(found.name, buildable.targetName);
      }
      const workspace = readWorkspace(
        join(project.path, "project.xcworkspace"),
      );
      assert.deepEqual(
        workspace.projects.map((projectPath) =>
          relative(project.directory, projectPath),
        ),
        [basename(project.path)],
      );
      assert.equal(workspace.packages, false);
      results.push(info);
    }
    const [pbxInfo, xcInfo] = results;
    if (!pbxInfo || !xcInfo) throw new Error("Missing format results");
    const info: ReturnType<typeof facts> = pbxInfo;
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
        { ...pbxInfo, products: [] },
        { ...xcInfo, products: [] },
      );
    } else {
      assert.deepEqual(pbxInfo, xcInfo);
    }

    for (const { name: schemeName, buildable } of info.schemes) {
      if (!buildable) throw new Error(`Missing buildable for ${schemeName}`);
      const target = info.targets.find(
        ({ name: targetName }) => targetName === buildable.targetName,
      );
      if (!target) throw new Error(`Missing target ${buildable.targetName}`);
      for (const { name: config, merged } of target.configurations) {
        const [snapshot] = readOracle<BuildSettingsSnapshot[]>(
          fixture,
          `${schemeName}-${config}`,
        );
        if (!snapshot)
          throw new Error(`Missing oracle ${schemeName}-${config}`);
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
      assert.deepEqual(pbxInfo.packages, [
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
        pbxInfo.targets.map(({ products }) => products),
        [["ArgumentParser"], ["ArgumentParser"], ["LocalPackage"], []],
      );
    } else {
      assert.deepEqual(pbxInfo.packages, []);
      const firstTarget = pbxInfo.targets[0];
      assert.ok(firstTarget);
      const firstConfig = firstTarget.configurations[0];
      assert.ok(firstConfig);
      assert.equal(firstConfig.merged.SWIFT_VERSION, "5.0");
      assert.ok(firstConfig.base);
      assert.equal(
        posix.basename(firstConfig.base),
        "Pods-HelloWorld.debug.xcconfig",
      );
    }
  });
}

test("Showcase exposes its implicit package product without project-level packages", () => {
  const project = readProject(
    fixturePath("showcase-xcproj", "Showcase.xcodeproj"),
  );
  assert.equal(project.format, "xcproj");
  const [target] = targets(project);
  assert.ok(target);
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
  assert.ok(product);
  assert.equal(product.productName, "SwiftUIIntrospect");
  assert.equal(product.packageId, null);
  assert.deepEqual(target.packageProductDependencies, [product.id]);
  assert.equal(
    project.objects.get(product.id)?.isa,
    "XCSwiftPackageProductDependency",
  );
  const [scheme] = readSchemes(project);
  assert.ok(scheme);
  assert.equal(scheme.name, "Showcase");
  assert.equal(scheme.buildable?.targetId, target.id);
  assert.equal(scheme.buildScripts, false);
});
