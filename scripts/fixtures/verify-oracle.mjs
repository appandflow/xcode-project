import { execFileSync, spawnSync } from "node:child_process";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const fixtures = fileURLToPath(
  new URL("../../test/fixtures/", import.meta.url),
);
const args = process.argv.slice(2);
const write = args[0] === "--write";
if (args.length !== Number(write)) {
  throw new Error("Usage: node scripts/fixtures/verify-oracle.mjs [--write]");
}
if (process.platform !== "darwin") {
  throw new Error("The fixture oracle requires macOS and Xcode 27.1");
}

const env = {
  HOME: homedir(),
  PATH: "/usr/bin:/bin:/usr/sbin:/sbin",
  ...(process.env.DEVELOPER_DIR && {
    DEVELOPER_DIR: process.env.DEVELOPER_DIR,
  }),
};
const version = xcodebuild(["-version"]);
if (!version.startsWith("Xcode 27.1\n")) {
  throw new Error(`Expected Xcode 27.1, got ${version.trim()}`);
}
const developerDir =
  env.DEVELOPER_DIR ??
  execFileSync("xcode-select", ["-p"], { encoding: "utf8" }).trim();
const temp = realpathSync(mkdtempSync(join(tmpdir(), "xcode-project-oracle-")));
const projectDir = join(temp, "project");
const derivedData = join(temp, "DerivedData");
const accountSettings = new Set([
  "ALTERNATE_GROUP",
  "ALTERNATE_OWNER",
  "GID",
  "GROUP",
  "INSTALL_GROUP",
  "INSTALL_OWNER",
  "UID",
  "USER",
  "VERSION_INFO_BUILDER",
]);
const paths = [
  [projectDir, "<PROJECT>"],
  [derivedData, "<DERIVED_DATA>"],
  [temp, "<TEMP>"],
  [developerDir.replace(/\/Contents(?:\/Developer)?$/, ""), "<XCODE>"],
  [env.HOME, "<HOME>"],
].flatMap(([path, token]) =>
  path.startsWith("/private/")
    ? [
        [path, token],
        [path.slice("/private".length), token],
      ]
    : [[path, token]],
);

function xcodebuild(args, offline = false) {
  const result = spawnSync("/usr/bin/xcodebuild", args, {
    encoding: "utf8",
    env: offline ? { ...env, COMPILER_DISABLE_SWIFT: "1" } : env,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(
      `xcodebuild ${args.join(" ")} failed (${result.status}):\n${result.stderr}`,
    );
  }
  return result.stdout;
}

function normalize(json) {
  const output = JSON.stringify(
    JSON.parse(json),
    (key, value) => {
      if (value && typeof value === "object" && !Array.isArray(value)) {
        return Object.fromEntries(
          Object.keys(value)
            .sort()
            .map((key) => [key, value[key]]),
        );
      }
      if (typeof value !== "string") return value;
      if (accountSettings.has(key)) return `<${key}>`;
      if (key.startsWith("MAC_OS_X_")) return "<HOST_MACOS>";
      for (const [path, token] of paths) value = value.replaceAll(path, token);
      return value
        .replace(
          /(?:\/private)?\/var\/folders\/[^/\s]+\/[^/\s]+\/([CT])(?=\/|$)/g,
          "<USER_$1>",
        )
        .replace(
          /(^|[\s":=])\/(?=(?:Applications|System|Library|usr|bin|sbin|tmp)(?:\/|$))/g,
          "$1<SYSTEM_ROOT>/",
        );
    },
    2,
  );
  if (/\/(?:Users|home)\//.test(output)) {
    throw new Error(
      "An unnormalized home directory was found in the oracle output",
    );
  }
  return `${output}\n`;
}

function compare(expected, actual, label) {
  const result = spawnSync("/usr/bin/diff", ["-u", expected, actual], {
    encoding: "utf8",
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`${label}\n${result.stdout}${result.stderr}`);
  }
}

try {
  for (const [name, project, schemes] of [
    ["rn-bare", "HelloWorld.xcodeproj", ["HelloWorld"]],
    ["packages", "Packages.xcodeproj", ["FixtureApp", "FixtureFramework"]],
  ]) {
    const fixture = join(fixtures, name);
    const offline = name === "packages";
    const commands = [["list.json", ["-list"]]];
    for (const scheme of schemes) {
      for (const config of ["Debug", "Release"]) {
        commands.push([
          `${scheme}-${config}.json`,
          [
            "-showBuildSettings",
            "-scheme",
            scheme,
            "-configuration",
            config,
            "-destination",
            "generic/platform=iOS",
            "-derivedDataPath",
            derivedData,
          ],
        ]);
      }
    }
    for (const format of ["pbxproj", "xcproj"]) {
      rmSync(projectDir, { recursive: true, force: true });
      rmSync(derivedData, { recursive: true, force: true });
      cpSync(join(fixture, format), projectDir, { recursive: true });
      const resultsDir = join(temp, format);
      mkdirSync(resultsDir, { recursive: true });
      for (const [file, command] of commands) {
        const json = xcodebuild(
          [
            ...command,
            "-json",
            "-project",
            join(projectDir, project),
            ...(offline
              ? ["-disableAutomaticPackageResolution", "-skipPackageUpdates"]
              : []),
          ],
          offline,
        );
        writeFileSync(join(resultsDir, file), normalize(json));
      }
    }
    const oracleDir = join(fixture, "oracle");
    if (write) mkdirSync(oracleDir, { recursive: true });
    for (const [file] of commands) {
      const pbx = join(temp, "pbxproj", file);
      const xc = join(temp, "xcproj", file);
      compare(pbx, xc, `${name}/${file} differs between pbxproj and xcproj`);
    }
    for (const [file] of commands) {
      const pbx = join(temp, "pbxproj", file);
      const oracle = join(oracleDir, file);
      if (write) cpSync(pbx, oracle);
      else compare(oracle, pbx, `${name}/${file} differs from the oracle`);
    }
    console.log(
      `${name}: both formats agree (${commands.length} oracle files)`,
    );
  }
} finally {
  rmSync(temp, { recursive: true, force: true });
}
