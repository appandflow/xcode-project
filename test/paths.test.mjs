import assert from "node:assert/strict";
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { basename, dirname, join, relative } from "node:path";
import { test } from "node:test";
import {
  parsePbxproj,
  parseXcproj,
  readProject,
  readSchemes,
  readWorkspace,
  XcodeProjectError,
} from "xcode-project";

function scratch(t) {
  const dir = mkdtempSync(join(tmpdir(), "xcode-project-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function write(path, text) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
  return path;
}

test("readProject accepts either definition file, a bundle, and a folder with one bundle", (t) => {
  const dir = scratch(t);
  const pbxFolder = join(dir, "pbx");
  const xcFolder = join(dir, "xc");
  const pbx = join(pbxFolder, "Pbx.xcodeproj");
  const xc = join(xcFolder, "Xc.xcodeproj");
  const pbxFile = write(
    join(pbx, "project.pbxproj"),
    "{ objects = { ROOT = { isa = PBXProject; }; }; rootObject = ROOT; }",
  );
  const xcFile = write(join(xc, "project.xcproj"), '{"id":"ROOT"}');
  write(join(pbxFolder, "Ignored.xcodeproj"), "not a bundle");
  for (const [format, bundle, inputs] of [
    ["pbxproj", pbx, [pbxFile, pbx, pbxFolder]],
    ["xcproj", xc, [xcFile, xc, xcFolder]],
  ]) {
    for (const path of inputs) {
      const project = readProject(path);
      assert.equal(project.format, format);
      assert.equal(project.root, project.objects.get("ROOT"));
      assert.equal(basename(project.path), basename(bundle));
      assert.equal(relative(project.directory, project.path), basename(bundle));
    }
  }
  assert.throws(() => readProject(join(pbx, "project.xcproj")), {
    name: "XcodeProjectError",
    code: "not-found",
  });
});

test("package exports support require(esm)", () => {
  const require = createRequire(import.meta.url);
  const loaded = require("xcode-project");
  assert.equal(loaded.readProject, readProject);
  assert.equal(loaded.parsePbxproj, parsePbxproj);
  assert.equal(loaded.parseXcproj, parseXcproj);
});

test("readProject reports not-found for nonexistent paths", (t) => {
  const dir = scratch(t);
  for (const missing of [
    join(dir, "Missing"),
    join(dir, "Missing.xcodeproj"),
    join(dir, "Missing.xcodeproj", "project.pbxproj"),
  ]) {
    assert.throws(() => readProject(missing), {
      name: "XcodeProjectError",
      code: "not-found",
    });
  }
});

test("readProject names the candidates for zero and multiple bundles", (t) => {
  const dir = scratch(t);
  assert.throws(() => readProject(dir), {
    name: "XcodeProjectError",
    code: "not-found",
    message: /No \.xcodeproj found/,
  });
  mkdirSync(join(dir, "B.xcodeproj"));
  mkdirSync(join(dir, "A.xcodeproj"));
  assert.throws(() => readProject(dir), {
    name: "XcodeProjectError",
    code: "ambiguous",
    message: /A\.xcodeproj, B\.xcodeproj/,
  });
  assert.throws(() => readProject(join(dir, "A.xcodeproj")), {
    name: "XcodeProjectError",
    code: "not-found",
  });
});

test("readProject refuses both definition files even when one is explicit", (t) => {
  const dir = scratch(t);
  const bundle = join(dir, "Both.xcodeproj");
  const files = [
    write(join(bundle, "project.xcproj"), "{}"),
    write(join(bundle, "project.pbxproj"), "{}"),
  ];
  for (const path of [dir, bundle, ...files]) {
    assert.throws(
      () => readProject(path),
      (error) => {
        assert.ok(error instanceof XcodeProjectError);
        assert.match(
          error.message,
          /Both\.xcodeproj holds both project\.pbxproj and project\.xcproj/,
        );
        assert.match(error.remedy, /remove the obsolete file/);
        assert.equal(error.unsupported, false);
        return true;
      },
    );
  }
});

test("workspace resolves grouped, container, and absolute references and sees local packages", (t) => {
  const dir = scratch(t);
  const workspace = join(dir, "Example.xcworkspace");
  const absolute = join(dir, "Outside.xcodeproj")
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;");
  const data = write(
    join(workspace, "contents.xcworkspacedata"),
    `<?xml version='1.0'?>
    <Workspace>
      <!-- <FileRef location="group:Ignore.xcodeproj" /> -->
      <Group location="group:Apps">
        <FileRef location='group:A &amp; B.xcodeproj' />
        <Group location="group:Nested">
          <FileRef location="container:Apps/A &amp; B.xcodeproj" />
          <FileRef location="group:C&#x20;D.xcodeproj" />
        </Group>
      </Group>
      <FileRef location="absolute:${absolute}" />
      <FileRef location="group:Local&#80;ackage" />
      <FileRef location="group:Tests.xctestplan" />
      <FileRef location="developer:Library/Notes.md" />
    </Workspace>`,
  );
  write(
    join(dir, "LocalPackage", "Package.swift"),
    "import PackageDescription",
  );
  for (const path of [workspace, data]) {
    const result = readWorkspace(path);
    assert.deepEqual(
      result.projects.map((path) => relative(dir, path)),
      [
        join("Apps", "A & B.xcodeproj"),
        join("Apps", "Nested", "C D.xcodeproj"),
        "Outside.xcodeproj",
      ],
    );
    assert.equal(result.packages, true);
  }
});

test("readWorkspace realpaths existing project paths to match readProject().path", (t) => {
  const dir = scratch(t);
  const realDir = join(dir, "Real");
  const projectBundle = join(realDir, "App.xcodeproj");
  write(join(projectBundle, "project.xcproj"), '{"id":"ROOT"}');
  const linkedDir = join(dir, "Link");
  symlinkSync(
    realDir,
    linkedDir,
    process.platform === "win32" ? "junction" : "dir",
  );
  const workspace = join(dir, "Example.xcworkspace");
  write(
    join(workspace, "contents.xcworkspacedata"),
    `<Workspace>
      <FileRef location="group:Link/App.xcodeproj" />
      <FileRef location="group:Real/App.xcodeproj" />
    </Workspace>`,
  );
  const result = readWorkspace(workspace);
  const project = readProject(join(linkedDir, "App.xcodeproj"));
  assert.deepEqual(result.projects, [project.path]);
});

function scheme(body) {
  return `<?xml version="1.0"?><Scheme>${body}</Scheme>`;
}

const action =
  '<ExecutionAction ActionType="Xcode.IDEStandardExecutionActionsCore.ExecutionActionType.ShellScriptAction"><ActionContent scriptText="printf &quot;%s&quot; &#x3E; file" /></ExecutionAction>';
const reference =
  '<BuildableReference BlueprintIdentifier="APP" BlueprintName="A &amp; B &lt;C&gt; &apos;D&apos; &quot;E&quot; &#x1F600;" BuildableName="App.app" ReferencedContainer="container:App.xcodeproj" />';
const build = `<BuildActionEntries><BuildActionEntry>${reference}</BuildActionEntry></BuildActionEntries>`;

test("schemes include workspace and project files, report buildable source, and detect any ExecutionAction", (t) => {
  const dir = scratch(t);
  const workspace = join(dir, "Top.xcworkspace");
  const project = join(dir, "App.xcodeproj");
  const inWorkspace = join(workspace, "xcshareddata", "xcschemes");
  const inProject = join(project, "xcshareddata", "xcschemes");
  const user = join(project, "xcuserdata", "User.xcuserdatad", "xcschemes");
  write(
    join(workspace, "contents.xcworkspacedata"),
    '<Workspace><FileRef location="group:App.xcodeproj" /></Workspace>',
  );
  write(
    join(inWorkspace, "Pre.xcscheme"),
    scheme(
      `<BuildAction><PreActions>${action}</PreActions>${build}</BuildAction>`,
    ),
  );
  write(
    join(inProject, "Post.xcscheme"),
    scheme(`
    <BuildAction><PostActions>${action}</PostActions>${build}</BuildAction>
    <LaunchAction><BuildableProductRunnable><BuildableReference BlueprintIdentifier="RUN" /></BuildableProductRunnable></LaunchAction>
  `),
  );
  write(
    join(inProject, "LaunchActionScript.xcscheme"),
    scheme(`
    <BuildAction>${build}</BuildAction>
    <LaunchAction><PreActions>${action}</PreActions></LaunchAction>
  `),
  );
  write(
    join(inProject, "MailAction.xcscheme"),
    scheme(`
    <TestAction><PostActions><ExecutionAction ActionType="Mail" /></PostActions></TestAction>
  `),
  );
  write(
    join(inProject, "CommentOnly.xcscheme"),
    scheme(
      `<!-- <BuildAction><PreActions>${action}</PreActions></BuildAction> --><TestAction />`,
    ),
  );
  write(join(user, "User.xcscheme"), scheme("<BuildAction />"));
  const schemes = readSchemes(workspace);
  assert.deepEqual(
    schemes.map(({ name }) => name),
    ["Pre", "CommentOnly", "LaunchActionScript", "MailAction", "Post"],
  );
  assert.deepEqual(
    schemes.map(({ path }) => basename(path)),
    [
      "Pre.xcscheme",
      "CommentOnly.xcscheme",
      "LaunchActionScript.xcscheme",
      "MailAction.xcscheme",
      "Post.xcscheme",
    ],
  );
  assert.deepEqual(
    schemes.map(({ buildScripts }) => buildScripts),
    [true, false, true, true, true],
  );
  assert.deepEqual(schemes[0].buildable, {
    source: "build",
    targetId: "APP",
    targetName: "A & B <C> 'D' \"E\" 😀",
    productName: "App.app",
    container: "container:App.xcodeproj",
  });
  assert.equal(schemes[1].buildable, null);
  assert.equal(schemes[2].buildable.source, "build");
  assert.equal(schemes[3].buildable, null);
  assert.deepEqual(schemes[4].buildable, {
    source: "launch",
    targetId: "RUN",
    targetName: null,
    productName: null,
    container: null,
  });
  assert.deepEqual(readSchemes(project), schemes.slice(1));
});

for (const [description, xml] of [
  ["unbalanced elements", "<Workspace><Group></Workspace>"],
  ["more than one root", "<Workspace/><Workspace/>"],
  ["a doctype", '<!DOCTYPE Workspace SYSTEM "no-read.dtd"><Workspace/>'],
  [
    "an unknown entity",
    '<Workspace><FileRef location="group:&unknown;"/></Workspace>',
  ],
  [
    "an invalid numeric entity",
    '<Workspace><FileRef location="group:&#0;"/></Workspace>',
  ],
  ["duplicate attributes", '<Workspace version="1" version="2"/>'],
  ["a wrong root element", "<Scheme/>"],
  [
    "an unsupported project reference",
    '<Workspace><FileRef location="developer:App.xcodeproj"/></Workspace>',
  ],
]) {
  test(`workspace refuses ${description} with a typed error`, (t) => {
    const dir = scratch(t);
    const file = write(
      join(dir, "Example.xcworkspace", "contents.xcworkspacedata"),
      xml,
    );
    assert.throws(() => readWorkspace(file), {
      name: "XcodeProjectError",
      code: "invalid-xml",
      unsupported: false,
    });
  });
}
