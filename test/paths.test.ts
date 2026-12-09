import assert from "node:assert/strict";
import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { basename, dirname, join, relative, resolve } from "node:path";
import { test, type TestContext } from "node:test";
import {
  parsePbxproj,
  parseXcproj,
  readProject,
  readSchemes,
  readWorkspace,
  XcodeProjectError,
  type Project,
} from "xcode-project";

function scratch(t: TestContext): string {
  const dir = mkdtempSync(join(tmpdir(), "xcode-project-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function write(path: string, text: string): string {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
  return path;
}

function symlinkDir(t: TestContext, target: string, link: string): boolean {
  try {
    symlinkSync(
      target,
      link,
      process.platform === "win32" ? "junction" : "dir",
    );
    return true;
  } catch (cause) {
    if (process.platform === "win32") {
      t.skip(`symlink creation unavailable: ${String(cause)}`);
      return false;
    }
    throw cause;
  }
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
  const cases: ReadonlyArray<
    readonly ["pbxproj" | "xcproj", string, string[]]
  > = [
    ["pbxproj", pbx, [pbxFile, pbx, pbxFolder]],
    ["xcproj", xc, [xcFile, xc, xcFolder]],
  ];
  for (const [format, bundle, inputs] of cases) {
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
  const loaded = require("xcode-project") as {
    readProject: typeof readProject;
    parsePbxproj: typeof parsePbxproj;
    parseXcproj: typeof parseXcproj;
  };
  assert.equal(loaded.readProject, readProject);
  assert.equal(loaded.parsePbxproj, parsePbxproj);
  assert.equal(loaded.parseXcproj, parseXcproj);
});

test("readProject, readWorkspace, and readSchemes report not-found for nonexistent paths", (t) => {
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
    assert.throws(() => readSchemes(missing), {
      name: "XcodeProjectError",
      code: "not-found",
    });
  }
  for (const missingWorkspace of [
    join(dir, "Missing.xcworkspace"),
    join(dir, "Missing.xcworkspace", "contents.xcworkspacedata"),
  ]) {
    assert.throws(() => readWorkspace(missingWorkspace), {
      name: "XcodeProjectError",
      code: "not-found",
    });
    assert.throws(() => readSchemes(missingWorkspace), {
      name: "XcodeProjectError",
      code: "not-found",
    });
  }
  const missingProject: Project = {
    format: "xcproj",
    path: join(dir, "Gone.xcodeproj"),
    directory: dir,
    root: { isa: "PBXProject" },
    objects: new Map(),
  };
  assert.throws(() => readSchemes(missingProject), {
    name: "XcodeProjectError",
    code: "not-found",
  });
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
      result.projects.map((projectPath) => relative(dir, projectPath)),
      [
        join("Apps", "A & B.xcodeproj"),
        join("Apps", "Nested", "C D.xcodeproj"),
        "Outside.xcodeproj",
      ],
    );
    assert.equal(result.packages, true);
  }
});

test("readProject keeps symlink parent for directory and readWorkspace dedupes by realpath keeping first resolved path", (t) => {
  const dir = scratch(t);
  const realDir = join(dir, "Real");
  const realBundle = join(realDir, "Real.xcodeproj");
  write(join(realBundle, "project.xcproj"), '{"id":"ROOT"}');
  const linkDir = join(dir, "Link");
  mkdirSync(linkDir, { recursive: true });
  const linkBundle = join(linkDir, "App.xcodeproj");
  if (!symlinkDir(t, realBundle, linkBundle)) return;

  for (const input of [
    linkBundle,
    join(linkBundle, "project.xcproj"),
    linkDir,
  ]) {
    const project = readProject(input);
    assert.equal(project.path, realpathSync(realBundle));
    assert.equal(project.directory, realpathSync(linkDir));
  }

  const workspace = join(dir, "Example.xcworkspace");
  write(
    join(workspace, "contents.xcworkspacedata"),
    `<Workspace>
      <FileRef location="group:Link/App.xcodeproj" />
      <FileRef location="group:Real/Real.xcodeproj" />
    </Workspace>`,
  );
  const result = readWorkspace(workspace);
  assert.deepEqual(result.projects, [resolve(linkBundle)]);
  const fromWorkspace = readProject(result.projects[0]!);
  assert.equal(fromWorkspace.path, realpathSync(realBundle));
  assert.equal(fromWorkspace.directory, realpathSync(linkDir));
});

function scheme(body: string): string {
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
    join(inProject, "Remote.xcscheme"),
    scheme(`
    <BuildAction>${build}</BuildAction>
    <LaunchAction><RemoteRunnable><BuildableReference BlueprintIdentifier="WATCH" BlueprintName="WatchApp" BuildableName="WatchApp.app" ReferencedContainer="container:App.xcodeproj" /></RemoteRunnable></LaunchAction>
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
    [
      "Pre",
      "CommentOnly",
      "LaunchActionScript",
      "MailAction",
      "Post",
      "Remote",
    ],
  );
  assert.deepEqual(
    schemes.map(({ path }) => basename(path)),
    [
      "Pre.xcscheme",
      "CommentOnly.xcscheme",
      "LaunchActionScript.xcscheme",
      "MailAction.xcscheme",
      "Post.xcscheme",
      "Remote.xcscheme",
    ],
  );
  assert.deepEqual(
    schemes.map(({ buildScripts }) => buildScripts),
    [true, false, true, true, true, false],
  );
  assert.deepEqual(schemes[0]?.buildable, {
    source: "build",
    targetId: "APP",
    targetName: "A & B <C> 'D' \"E\" 😀",
    productName: "App.app",
    container: "container:App.xcodeproj",
  });
  assert.equal(schemes[1]?.buildable, null);
  assert.equal(schemes[2]?.buildable?.source, "build");
  assert.equal(schemes[3]?.buildable, null);
  assert.deepEqual(schemes[4]?.buildable, {
    source: "launch",
    targetId: "RUN",
    targetName: null,
    productName: null,
    container: null,
  });
  assert.deepEqual(schemes[5]?.buildable, {
    source: "remote",
    targetId: "WATCH",
    targetName: "WatchApp",
    productName: "WatchApp.app",
    container: "container:App.xcodeproj",
  });
  assert.deepEqual(readSchemes(project), schemes.slice(1));
});

test("readSchemes reports source remote for RemoteRunnable and preserves lookup order", (t) => {
  const dir = scratch(t);
  const project = join(dir, "Watch.xcodeproj");
  const shared = join(project, "xcshareddata", "xcschemes");
  write(
    join(shared, "1-RemoteOnly.xcscheme"),
    scheme(`
      <BuildAction>${build}</BuildAction>
      <LaunchAction>
        <RemoteRunnable runnableDebuggingMode="2" BundleIdentifier="com.apple.Carousel">
          <BuildableReference BlueprintIdentifier="WATCH" BlueprintName="WatchApp" BuildableName="WatchApp.app" ReferencedContainer="container:Watch.xcodeproj" />
        </RemoteRunnable>
      </LaunchAction>
    `),
  );
  write(
    join(shared, "2-LaunchBeatsRemote.xcscheme"),
    scheme(`
      <BuildAction>${build}</BuildAction>
      <LaunchAction>
        <RemoteRunnable>
          <BuildableReference BlueprintIdentifier="WATCH" BlueprintName="WatchApp" BuildableName="WatchApp.app" ReferencedContainer="container:Watch.xcodeproj" />
        </RemoteRunnable>
        <BuildableProductRunnable>
          <BuildableReference BlueprintIdentifier="IOS" BlueprintName="App" BuildableName="App.app" ReferencedContainer="container:Watch.xcodeproj" />
        </BuildableProductRunnable>
      </LaunchAction>
    `),
  );
  write(
    join(shared, "3-RemoteWithoutRefFallsBackToBuild.xcscheme"),
    scheme(`
      <BuildAction>${build}</BuildAction>
      <LaunchAction>
        <RemoteRunnable runnableDebuggingMode="2" BundleIdentifier="com.apple.Carousel" />
      </LaunchAction>
    `),
  );
  const [remoteOnly, launchBeatsRemote, buildFallback] = readSchemes(project);
  assert.deepEqual(remoteOnly?.buildable, {
    source: "remote",
    targetId: "WATCH",
    targetName: "WatchApp",
    productName: "WatchApp.app",
    container: "container:Watch.xcodeproj",
  });
  assert.deepEqual(launchBeatsRemote?.buildable, {
    source: "launch",
    targetId: "IOS",
    targetName: "App",
    productName: "App.app",
    container: "container:Watch.xcodeproj",
  });
  assert.equal(buildFallback?.buildable?.source, "build");
  assert.equal(buildFallback?.buildable?.targetId, "APP");
});

test("readSchemes on a Project uses Project.path directly without searching for a child bundle", (t) => {
  const dir = scratch(t);
  const customBundle = join(dir, "CustomBundle");
  write(
    join(customBundle, "xcshareddata", "xcschemes", "Direct.xcscheme"),
    scheme(`<BuildAction>${build}</BuildAction>`),
  );
  write(
    join(
      customBundle,
      "Child.xcodeproj",
      "xcshareddata",
      "xcschemes",
      "Child.xcscheme",
    ),
    scheme(`<BuildAction>${build}</BuildAction>`),
  );
  const project: Project = {
    format: "xcproj",
    path: customBundle,
    directory: dir,
    root: { isa: "PBXProject" },
    objects: new Map(),
  };
  assert.deepEqual(
    readSchemes(project).map(({ name }) => name),
    ["Direct"],
  );
});

test("readSchemes keeps owner path for symlinked xcshareddata and dedupes by realpath", (t) => {
  const dir = scratch(t);
  const sharedTarget = join(dir, "SharedData");
  write(
    join(sharedTarget, "xcschemes", "Shared.xcscheme"),
    scheme(`<BuildAction>${build}</BuildAction>`),
  );
  const appBundle = join(dir, "App.xcodeproj");
  const otherBundle = join(dir, "Other.xcodeproj");
  write(join(appBundle, "project.xcproj"), '{"id":"ROOT"}');
  write(join(otherBundle, "project.xcproj"), '{"id":"ROOT"}');
  if (!symlinkDir(t, sharedTarget, join(appBundle, "xcshareddata"))) return;
  if (!symlinkDir(t, sharedTarget, join(otherBundle, "xcshareddata"))) return;

  const expectedPath = join(
    appBundle,
    "xcshareddata",
    "xcschemes",
    "Shared.xcscheme",
  );
  const fromPath = readSchemes(appBundle);
  assert.equal(fromPath.length, 1);
  assert.equal(fromPath[0]?.path, expectedPath);

  const project: Project = {
    format: "xcproj",
    path: appBundle,
    directory: dir,
    root: { isa: "PBXProject" },
    objects: new Map(),
  };
  const fromProject = readSchemes(project);
  assert.equal(fromProject.length, 1);
  assert.equal(fromProject[0]?.path, expectedPath);

  const workspace = join(dir, "Top.xcworkspace");
  write(
    join(workspace, "contents.xcworkspacedata"),
    `<Workspace>
      <FileRef location="group:App.xcodeproj" />
      <FileRef location="group:Other.xcodeproj" />
    </Workspace>`,
  );
  const fromWorkspace = readSchemes(workspace);
  assert.equal(fromWorkspace.length, 1);
  assert.equal(
    fromWorkspace[0]?.path,
    join(resolve(appBundle), "xcshareddata", "xcschemes", "Shared.xcscheme"),
  );
});

test("readWorkspace wraps deeply nested XML RangeError into XcodeProjectError", (t) => {
  const dir = scratch(t);
  const depth = 20_000;
  const file = write(
    join(dir, "Deep.xcworkspace", "contents.xcworkspacedata"),
    `<Workspace>${"<Group>".repeat(depth)}${"</Group>".repeat(depth)}</Workspace>`,
  );
  assert.throws(
    () => readWorkspace(file),
    (error) => {
      assert.ok(error instanceof XcodeProjectError);
      assert.equal(error.code, "invalid-xml");
      assert.equal(error.unsupported, false);
      return true;
    },
  );
});

const INVALID_WORKSPACES: ReadonlyArray<readonly [string, string]> = [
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
];

for (const [description, xml] of INVALID_WORKSPACES) {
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
