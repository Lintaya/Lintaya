// Node project support for the repository launcher ("Play").
//
// The launcher started out Python-only (a venv plus app.py / manage.py). This
// module answers the same three questions for a JavaScript project:
//
//   1. Is this a project Play can run, and with which dev server?
//   2. How are its dependencies installed?
//   3. How is its dev server started on a given port?
//
// Everything here is a pure function of the repository's files (injected as
// `exists` / `read`) and the running Node binary, so the decisions can be
// tested without touching the disk or spawning anything.
//
// Dev servers are started from the framework's own entry script with the
// running Node (process.execPath) rather than through `npm run dev`: the
// command line is then fully ours (host, port), no shell is involved, and a
// repo's `dev` script cannot add flags the launcher does not expect. A project
// whose framework is not recognised but declares a `dev` script falls back to
// running that script through its package manager, with the port in PORT.
const fs = require("node:fs");
const path = require("node:path");

// Checked in order: a project that uses Astro also depends on Vite, so the
// more specific framework has to win.
const FRAMEWORKS = [
  {
    id: "astro",
    dependency: "astro",
    bin: ["node_modules", "astro", "astro.js"],
    alternateBins: [["node_modules", "astro", "bin", "astro.mjs"]],
    args: (port) => ["dev", "--host", "127.0.0.1", "--port", String(port)],
  },
  {
    id: "next",
    dependency: "next",
    bin: ["node_modules", "next", "dist", "bin", "next"],
    args: (port) => ["dev", "--hostname", "127.0.0.1", "--port", String(port)],
  },
  {
    id: "vite",
    dependency: "vite",
    bin: ["node_modules", "vite", "bin", "vite.js"],
    args: (port) => ["--host", "127.0.0.1", "--port", String(port), "--strictPort"],
  },
];

// Lockfile → package manager. Without a lockfile npm is assumed.
const LOCKFILES = [
  { file: "pnpm-lock.yaml", manager: "pnpm" },
  { file: "yarn.lock", manager: "yarn" },
  { file: "bun.lockb", manager: "bun" },
  { file: "bun.lock", manager: "bun" },
  { file: "package-lock.json", manager: "npm" },
  { file: "npm-shrinkwrap.json", manager: "npm" },
];

function defaultRead(file) {
  return fs.readFileSync(file, "utf8");
}

function readPackageJson(repoPath, { exists = fs.existsSync, read = defaultRead } = {}) {
  const file = path.join(repoPath, "package.json");
  if (!exists(file)) return null;
  try {
    const parsed = JSON.parse(read(file));
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch (_) {
    return null;
  }
}

function frameworkOf(pkg) {
  const deps = { ...(pkg?.dependencies || {}), ...(pkg?.devDependencies || {}) };
  return FRAMEWORKS.find((fw) => Object.prototype.hasOwnProperty.call(deps, fw.dependency)) || null;
}

// An npm workspaces root whose `dev` script only delegates to one workspace
// (`npm run dev -w sites/web`): the framework lives in that workspace, so the
// dev server has to start there. Returns the workspace's relative directory.
function delegatedWorkspace(pkg, devScript) {
  if (!pkg?.workspaces || !devScript) return null;
  const match = devScript.match(/(?:^|\s)(?:-w|--workspace)(?:\s+|=)("?)([^\s"]+)\1/);
  if (!match) return null;
  const dir = path.normalize(match[2]);
  // Only a directory inside the repository: never let a script steer this
  // outside of it.
  if (path.isAbsolute(dir) || dir.split(path.sep).includes("..")) return null;
  return dir;
}

// Returns null when the repository is not a Node project Play can run, or
// { framework, packageManager, lockfile, devScript, appDir } when it is.
// `framework` is "astro" | "next" | "vite" | "script" (only a `dev` script to
// go on); `appDir` is the workspace the dev server runs in ("" for the root).
function detectNodeProject(repoPath, io = {}) {
  const exists = io.exists || fs.existsSync;
  if (!repoPath) return null;
  const pkg = readPackageJson(repoPath, io);
  if (!pkg) return null;

  const devScript = typeof pkg.scripts?.dev === "string" ? pkg.scripts.dev : null;
  let known = frameworkOf(pkg);
  let appDir = "";
  if (!known) {
    const workspace = delegatedWorkspace(pkg, devScript);
    const workspaceFramework = workspace ? frameworkOf(readPackageJson(path.join(repoPath, workspace), io)) : null;
    if (workspaceFramework) {
      known = workspaceFramework;
      appDir = workspace;
    }
  }
  const framework = known ? known.id : (devScript ? "script" : null);
  if (!framework) return null;

  const lock = LOCKFILES.find((entry) => exists(path.join(repoPath, entry.file))) || null;
  // `packageManager: "pnpm@9.1.0"` in package.json is the project's own word on
  // it, and corepack honours it — it beats guessing from a lockfile.
  const declared = typeof pkg.packageManager === "string" ? pkg.packageManager.split("@")[0] : null;
  const packageManager = ["npm", "pnpm", "yarn", "bun"].includes(declared)
    ? declared
    : (lock?.manager || "npm");

  return { framework, packageManager, lockfile: lock?.file || null, devScript, appDir };
}

// The framework's entry script. In a workspace it is usually hoisted to the
// root node_modules, but a workspace can hold its own copy: that one wins, the
// same way Node would resolve it from the workspace.
function frameworkBin(repoPath, project, exists) {
  const fw = FRAMEWORKS.find((entry) => entry.id === project?.framework);
  if (!fw) return null;
  const dirs = project.appDir ? [path.join(repoPath, project.appDir), repoPath] : [repoPath];
  const bins = [fw.bin, ...(fw.alternateBins || [])];
  const candidates = dirs.flatMap((dir) => bins.map((bin) => path.join(dir, ...bin)));
  return { fw, file: candidates.find((file) => exists(file)) || null, fallback: path.join(repoPath, ...fw.bin) };
}

// Dependencies count as installed once node_modules holds the framework's own
// entry script (or, for the script fallback, once node_modules exists at all).
function nodeDependenciesInstalled(repoPath, project, { exists = fs.existsSync } = {}) {
  if (!repoPath || !project) return false;
  const bin = frameworkBin(repoPath, project, exists);
  if (bin) return !!bin.file;
  return exists(path.join(repoPath, "node_modules"));
}

// npm ships next to the Node binary; running its CLI script with that same
// Node avoids spawning npm.cmd, which on Windows needs a shell.
function bundledNpmCli(execPath, exists) {
  const dir = path.dirname(execPath);
  const candidates = [
    path.join(dir, "node_modules", "npm", "bin", "npm-cli.js"),
    path.join(dir, "..", "lib", "node_modules", "npm", "bin", "npm-cli.js"),
  ];
  return candidates.find((candidate) => exists(candidate)) || null;
}

// { command, args, shell } to install the project's dependencies.
// A lockfile means a reproducible install (npm ci / --frozen-lockfile); the
// launcher should run what the repository pinned, not resolve new versions.
function nodeInstallCommand(project, {
  execPath = process.execPath,
  platform = process.platform,
  exists = fs.existsSync,
} = {}) {
  const locked = !!project?.lockfile;
  const manager = project?.packageManager || "npm";
  const shell = platform === "win32";

  if (manager === "npm") {
    const args = [locked ? "ci" : "install", "--no-fund", "--no-audit"];
    const cli = bundledNpmCli(execPath, exists);
    if (cli) return { command: execPath, args: [cli, ...args], shell: false };
    return { command: "npm", args, shell };
  }
  if (manager === "pnpm") {
    return { command: "pnpm", args: ["install", ...(locked ? ["--frozen-lockfile"] : [])], shell };
  }
  if (manager === "yarn") {
    return { command: "yarn", args: ["install", ...(locked ? ["--frozen-lockfile"] : [])], shell };
  }
  return { command: "bun", args: ["install", ...(locked ? ["--frozen-lockfile"] : [])], shell };
}

// { command, args, shell, env, cwd } that starts the dev server on
// 127.0.0.1:port. `cwd` is the workspace for a delegating monorepo root.
function nodeDevCommand(repoPath, project, port, {
  execPath = process.execPath,
  platform = process.platform,
  exists = fs.existsSync,
} = {}) {
  const env = { PORT: String(port), HOST: "127.0.0.1", BROWSER: "none", FORCE_COLOR: "0", NO_COLOR: "1" };
  const bin = frameworkBin(repoPath, project, exists);
  if (bin) {
    const cwd = project.appDir ? path.join(repoPath, project.appDir) : repoPath;
    return { command: execPath, args: [bin.file || bin.fallback, ...bin.fw.args(port)], shell: false, env, cwd };
  }
  // Script fallback: run `dev` through the package manager and hope it reads
  // PORT — most dev servers do, and there is no flag every one of them takes.
  const manager = project?.packageManager || "npm";
  const shell = platform === "win32";
  if (manager === "npm") {
    const cli = bundledNpmCli(execPath, exists);
    if (cli) return { command: execPath, args: [cli, "run", "dev"], shell: false, env, cwd: repoPath };
  }
  return { command: manager, args: ["run", "dev"], shell, env, cwd: repoPath };
}

function processAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err.code === "EPERM";
  }
}

function runningDevServer(repoPath, project, {
  exists = fs.existsSync, read = defaultRead, isAlive = processAlive,
} = {}) {
  if (!repoPath || project?.framework !== "astro") return null;
  const file = path.join(repoPath, project.appDir || "", ".astro", "dev.json");
  try {
    if (!exists(file)) return null;
    const { pid, url } = JSON.parse(read(file));
    if (!Number.isSafeInteger(pid) || pid <= 0 || typeof url !== "string") return null;
    const parsed = new URL(url);
    if (!["http:", "https:"].includes(parsed.protocol)
      || !["127.0.0.1", "localhost", "[::1]"].includes(parsed.hostname)) return null;
    const port = Number(parsed.port || (parsed.protocol === "https:" ? 443 : 80));
    return port && isAlive(pid) ? { pid, port, url: parsed.origin } : null;
  } catch (_) {
    return null;
  }
}

function devLandingPath(repoPath, project, { exists = fs.existsSync, read = defaultRead } = {}) {
  if (!repoPath || project?.framework !== "astro") return null;
  for (const ext of ["mjs", "js", "ts", "mts"]) {
    const file = path.join(repoPath, project.appDir || "", "astro.config." + ext);
    if (!exists(file)) continue;
    try {
      const source = read(file).replace(
        /"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|\/\/[^\r\n]*|\/\*[\s\S]*?\*\//g,
        token => token.startsWith("/") ? " " : token,
      );
      const match = source.match(/\bdefaultLocale\s*:\s*(["'])([a-zA-Z0-9_-]+)\1/);
      return match ? "/" + match[2] + "/" : null;
    } catch (_) {
      return null;
    }
  }
  return null;
}

module.exports = {
  runningDevServer,
  devLandingPath,
  detectNodeProject,
  nodeDependenciesInstalled,
  nodeInstallCommand,
  nodeDevCommand,
};
