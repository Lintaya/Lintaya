const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const {
  detectNodeProject,
  nodeDependenciesInstalled,
  nodeInstallCommand,
  nodeDevCommand,
  runningDevServer,
  devLandingPath,
} = require("./node-project");

const REPO = path.join(path.sep, "repos", "site");

// A fake filesystem: `files` maps paths relative to REPO to their content
// (anything non-null exists).
function fakeIo(files) {
  const abs = Object.fromEntries(Object.entries(files).map(([rel, content]) => [path.join(REPO, rel), content]));
  return {
    exists: (file) => Object.prototype.hasOwnProperty.call(abs, file),
    read: (file) => abs[file],
  };
}

const pkg = (obj) => JSON.stringify(obj);

test("Astro dev server discovery requires a live pid and a loopback HTTP origin", () => {
  const project = { framework: "astro", appDir: "web" };
  const lookup = (content, alive = true, target = project) => runningDevServer(REPO, target, {
    ...fakeIo({ "web/.astro/dev.json": content }), isAlive: () => alive,
  });
  const lock = pkg({ pid: 42, port: 1234, url: "http://[::1]:4321/path?q=1" });
  assert.deepEqual(lookup(lock), { pid: 42, port: 4321, url: "http://[::1]:4321" });
  assert.equal(lookup(pkg({ pid: 42, url: "https://localhost" })).port, 443);
  assert.equal(lookup(lock, false), null);
  assert.equal(lookup(lock, true, { ...project, framework: "vite" }), null);
  assert.equal(runningDevServer(REPO, project, fakeIo({})), null);
  assert.equal(lookup("{"), null);
  for (const pid of [0, -1, 1.5, "42"]) {
    assert.equal(lookup(pkg({ pid, url: "http://localhost" })), null);
  }
  for (const url of ["bad", "ftp://localhost", "http://localhost.example", "http://127.0.0.1@site.test"]) {
    assert.equal(lookup(pkg({ pid: 42, url })), null);
  }
});

test("Astro landing paths use literal locales in the app directory", () => {
  const project = { framework: "astro", appDir: "web" };
  for (const ext of ["mjs", "js", "ts", "mts"]) {
    const io = fakeIo({ ["web/astro.config." + ext]: 'export default { i18n: { defaultLocale: "pt-BR" } }' });
    assert.equal(devLandingPath(REPO, project, io), "/pt-BR/");
    assert.equal(devLandingPath(REPO, { ...project, framework: "vite" }, io), null);
  }
  assert.equal(devLandingPath(REPO, project, fakeIo({ "web/astro.config.js": "defaultLocale: getLocale()" })), null);
  assert.equal(devLandingPath(REPO, project, fakeIo({})), null);
});

for (const [name, source] of [
  ["line comments", '// defaultLocale: "fr"\ndefaultLocale: "es"'],
  ["block comments", '/*\ndefaultLocale: "fr"\n*/ defaultLocale: "es"'],
  ["URLs", 'site: "https://example.com", defaultLocale: "es"'],
]) {
  test("Astro landing path handles " + name, () => {
    const io = fakeIo({ "astro.config.js": source });
    assert.equal(devLandingPath(REPO, { framework: "astro" }, io), "/es/");
  });
}

test("an Astro project is detected even though it also depends on Vite", () => {
  const io = fakeIo({
    "package.json": pkg({ scripts: { dev: "astro dev" }, dependencies: { astro: "^5.0.0", vite: "^6.0.0" } }),
    "package-lock.json": "{}",
  });
  assert.deepEqual(detectNodeProject(REPO, io), {
    framework: "astro", packageManager: "npm", lockfile: "package-lock.json", devScript: "astro dev", appDir: "",
  });
});

test("a workspaces root whose dev script delegates to one workspace runs that workspace's framework", () => {
  const io = fakeIo({
    "package.json": pkg({ workspaces: ["sites/*"], scripts: { dev: "npm run dev -w sites/web" } }),
    "package-lock.json": "{}",
    [path.join("sites", "web", "package.json")]: pkg({ dependencies: { astro: "^5.0.0" } }),
    [path.join("node_modules", "astro", "astro.js")]: "",
  });
  const project = detectNodeProject(REPO, io);
  assert.equal(project.framework, "astro");
  assert.equal(project.appDir, path.join("sites", "web"));
  // Hoisted to the root node_modules, as npm workspaces do.
  assert.equal(nodeDependenciesInstalled(REPO, project, io), true);
  const dev = nodeDevCommand(REPO, project, 4400, { execPath: "/node", platform: "win32", exists: io.exists });
  assert.equal(dev.cwd, path.join(REPO, "sites", "web"));
  assert.equal(dev.args[0], path.join(REPO, "node_modules", "astro", "astro.js"));
});

test("Astro 7 dependencies and its relocated CLI are recognised in a hoisted workspace", () => {
  const io = fakeIo({
    "package.json": pkg({ workspaces: ["sites/*"], scripts: { dev: "npm run dev -w sites/web" } }),
    [path.join("sites", "web", "package.json")]: pkg({ dependencies: { astro: "^7.0.0" } }),
    [path.join("node_modules", "astro", "bin", "astro.mjs")]: "",
  });
  const project = detectNodeProject(REPO, io);
  assert.equal(nodeDependenciesInstalled(REPO, project, io), true);
  const dev = nodeDevCommand(REPO, project, 4400, { execPath: "/node", exists: io.exists });
  assert.equal(dev.args[0], path.join(REPO, "node_modules", "astro", "bin", "astro.mjs"));
  assert.equal(dev.cwd, path.join(REPO, "sites", "web"));
  assert.equal(dev.shell, false);
});

test("a workspace's Astro CLI wins over a hoisted legacy Astro CLI", () => {
  const io = fakeIo({
    [path.join("sites", "web", "node_modules", "astro", "bin", "astro.mjs")]: "",
    [path.join("node_modules", "astro", "astro.js")]: "",
  });
  const dev = nodeDevCommand(REPO, { framework: "astro", appDir: path.join("sites", "web") }, 4400, { exists: io.exists });
  assert.equal(dev.args[0], path.join(REPO, "sites", "web", "node_modules", "astro", "bin", "astro.mjs"));
});

test("a workspace path that leaves the repository is ignored", () => {
  const io = fakeIo({
    "package.json": pkg({ workspaces: ["*"], scripts: { dev: "npm run dev -w ../elsewhere" } }),
  });
  const project = detectNodeProject(REPO, io);
  assert.equal(project.framework, "script");
  assert.equal(project.appDir, "");
});

test("Next and Vite are recognised from devDependencies too", () => {
  assert.equal(detectNodeProject(REPO, fakeIo({ "package.json": pkg({ devDependencies: { next: "15" } }) })).framework, "next");
  assert.equal(detectNodeProject(REPO, fakeIo({ "package.json": pkg({ devDependencies: { vite: "6" } }) })).framework, "vite");
});

test("a project with only a dev script falls back to running it", () => {
  const project = detectNodeProject(REPO, fakeIo({ "package.json": pkg({ scripts: { dev: "node server.js" } }) }));
  assert.equal(project.framework, "script");
  assert.equal(project.packageManager, "npm");
  assert.equal(project.lockfile, null);
});

test("a package.json with nothing to run, or none at all, is not a Node project", () => {
  assert.equal(detectNodeProject(REPO, fakeIo({ "package.json": pkg({ dependencies: { lodash: "4" } }) })), null);
  assert.equal(detectNodeProject(REPO, fakeIo({})), null);
  assert.equal(detectNodeProject(REPO, fakeIo({ "package.json": "{ not json" })), null);
});

test("the package manager comes from package.json first, then the lockfile", () => {
  const fromLock = detectNodeProject(REPO, fakeIo({ "package.json": pkg({ devDependencies: { astro: "5" } }), "pnpm-lock.yaml": "" }));
  assert.equal(fromLock.packageManager, "pnpm");
  const declared = detectNodeProject(REPO, fakeIo({
    "package.json": pkg({ packageManager: "yarn@4.1.0", devDependencies: { astro: "5" } }),
    "package-lock.json": "{}",
  }));
  assert.equal(declared.packageManager, "yarn");
});

test("dependencies count as installed only once the framework's own script is there", () => {
  const project = { framework: "astro" };
  assert.equal(nodeDependenciesInstalled(REPO, project, fakeIo({ "node_modules": "" })), false);
  assert.equal(nodeDependenciesInstalled(REPO, project, fakeIo({ [path.join("node_modules", "astro", "astro.js")]: "" })), true);
  assert.equal(nodeDependenciesInstalled(REPO, { framework: "script" }, fakeIo({ "node_modules": "" })), true);
});

test("npm installs with the CLI bundled next to Node, reproducibly when locked", () => {
  const execPath = path.join(path.sep, "node", "node.exe");
  const cli = path.join(path.sep, "node", "node_modules", "npm", "bin", "npm-cli.js");
  const exists = (file) => file === cli;
  assert.deepEqual(
    nodeInstallCommand({ packageManager: "npm", lockfile: "package-lock.json" }, { execPath, platform: "win32", exists }),
    { command: execPath, args: [cli, "ci", "--no-fund", "--no-audit"], shell: false },
  );
  assert.deepEqual(
    nodeInstallCommand({ packageManager: "npm", lockfile: null }, { execPath, platform: "win32", exists }).args.slice(1),
    ["install", "--no-fund", "--no-audit"],
  );
});

test("pnpm and yarn shims need a shell on Windows only", () => {
  const opts = (platform) => ({ execPath: "/node", platform, exists: () => false });
  assert.deepEqual(
    nodeInstallCommand({ packageManager: "pnpm", lockfile: "pnpm-lock.yaml" }, opts("win32")),
    { command: "pnpm", args: ["install", "--frozen-lockfile"], shell: true },
  );
  assert.equal(nodeInstallCommand({ packageManager: "yarn", lockfile: null }, opts("linux")).shell, false);
});

test("Astro's dev server is started directly, bound to localhost on the given port", () => {
  const dev = nodeDevCommand(REPO, { framework: "astro" }, 4321, { execPath: "/node", platform: "win32", exists: () => false });
  assert.equal(dev.command, "/node");
  assert.equal(dev.shell, false);
  assert.deepEqual(dev.args, [path.join(REPO, "node_modules", "astro", "astro.js"), "dev", "--host", "127.0.0.1", "--port", "4321"]);
  assert.equal(dev.env.PORT, "4321");
});

test("Next and Vite get their own host and port flags", () => {
  const io = { execPath: "/node", platform: "linux", exists: () => false };
  assert.deepEqual(nodeDevCommand(REPO, { framework: "next" }, 3001, io).args.slice(1), ["dev", "--hostname", "127.0.0.1", "--port", "3001"]);
  assert.deepEqual(nodeDevCommand(REPO, { framework: "vite" }, 5174, io).args.slice(1), ["--host", "127.0.0.1", "--port", "5174", "--strictPort"]);
});

test("the script fallback runs `dev` through the package manager with PORT set", () => {
  const dev = nodeDevCommand(REPO, { framework: "script", packageManager: "pnpm" }, 8080, { execPath: "/node", platform: "win32", exists: () => false });
  assert.deepEqual({ command: dev.command, args: dev.args, shell: dev.shell }, { command: "pnpm", args: ["run", "dev"], shell: true });
  assert.equal(dev.env.PORT, "8080");
});
