// Read-only machine diagnostics. Only stable, allowlisted data leaves this service.
const path = require("node:path");
const { findPythonBin } = require("./python-bin");
const { detectBwBin } = require("./vault");
const { classifyVaultUnlockFailure } = require("./vault-errors");
const { readCliStatus, bwHealthCheck, serverUrlOf } = require("../../connectors/community/bitwarden/client");
const { COMMAND: APPROVAL_COMMAND } = require("../../routes/human-approval");

// better-sqlite3 and ssh2 work without their build scripts, and running them makes
// npm compile better-sqlite3 from source, which fails without a C++ toolchain.
const INSTALL_COMMAND = "npm --prefix server ci --ignore-scripts";

function versionOf(value) {
  return String(value || "").match(/\b\d{1,4}\.\d{1,4}\.\d{1,4}\b/)?.[0];
}

// The project's engines contract is a union of caret ranges. Avoid introducing
// a runtime dependency for this check; fail closed if that contract changes syntax.
function satisfiesNodeEngines(version, range) {
  const current = /^(\d+)\.(\d+)\.(\d+)$/.exec(version);
  if (!current) return false;
  const ranges = range.split("||").map(part => {
    const match = /^\^(\d+)\.(\d+)\.(\d+)$/.exec(part.trim());
    if (!match) throw new Error("unsupported-engines-range");
    return match.slice(1).map(Number);
  });
  const v = current.slice(1).map(Number);
  return ranges.some(([major, minor, patch]) => v[0] === major
    && (v[1] > minor || (v[1] === minor && v[2] >= patch))
    && (major > 0 || (v[1] === minor && (minor > 0 || v[2] === patch))));
}

function createDoctor({ config, vault, humanApproval, getConnectorStatus, kvGet = () => null,
  fs = require("node:fs"), spawn = require("node:child_process").spawn,
  clock = Date.now, healthCheck = bwHealthCheck, timeoutMs = 5000,
  setTimeout: later = setTimeout, clearTimeout: cancel = clearTimeout,
  setInterval: repeat = setInterval, clearInterval: stopRepeat = clearInterval,
  nodeVersion = process.versions.node, platform = process.platform, arch = process.arch,
  versionCheck = null, appVersion = "",
  satisfies = satisfiesNodeEngines,
}) {
  let report = { checkedAt: null, running: false, attention: false,
    summary: { ok: 0, warn: 0, error: 0, off: 0 }, checks: [] };
  let pending = null;
  let startupTimer;
  let interval;
  const readJSON = file => JSON.parse(fs.readFileSync(file, "utf8"));

  function probe(bin, holdUntilExit = false) {
    return new Promise(resolve => {
      let child, timer, notFound, output = "", finished = false, timedOut = false;
      const finish = result => {
        if (finished) return;
        finished = true;
        cancel(timer);
        resolve(result);
      };
      try {
        // Both are .cmd shims on Windows, which only a shell can start. The command is fixed text.
        const shell = platform === "win32" && (bin === "code" || bin === "bw");
        notFound = shell ? "program_missing" : "program_failed";
        child = spawn(shell ? `${bin} --version` : bin, shell ? [] : ["--version"], { windowsHide: true, shell, stdio: ["ignore", "pipe", "pipe"] });
        child.stdout.on("data", chunk => { output = (output + chunk).slice(0, 4096); });
        // Consume stderr without retaining or logging potentially sensitive text.
        child.stderr.on("data", () => {});
        child.on("error", () => finish({ code: timedOut ? "program_timeout" : "program_missing" }));
        child.on("close", code => finish(timedOut ? { code: "program_timeout" } : code === 0
          ? { code: "program_ready", version: versionOf(output) }
          // A shell reports a missing program as an exit code, never as an error event.
          : { code: notFound }));
        timer = later(() => {
          timedOut = true;
          if (!holdUntilExit) finish({ code: "program_timeout" });
          try { child.kill(); } catch {}
        }, timeoutMs);
      } catch { finish({ code: "program_missing" }); }
    });
  }

  async function check() {
    const checks = [];
    const add = (id, group, status, code, extra = {}) => checks.push({
      id, group, status, code, attention: status === "error" || status === "warn", ...extra,
    });
    const connectors = getConnectorStatus();
    const requiredGit = Object.entries(connectors).some(([id, c]) => /^(gitlab|github|bitbucket)\d*$/.test(id) && c.configured);
    const usesBw = vault.VAULT_MODE === "bitwarden";
    const bwConfigured = Boolean(connectors.bw?.configured);
    const binary = detectBwBin(config.serverDir, fs);
    let bwProgram;
    if (binary.script) {
      try {
        bwProgram = { code: "program_ready", version: versionOf(readJSON(path.join(config.serverDir, "node_modules/@bitwarden/cli/package.json")).version) };
      } catch { bwProgram = { code: "program_failed" }; }
    } else bwProgram = await vault.withBwLock(() => probe(binary.bin, true));
    const program = (id, result, required, usedBy) => add(id, "programs",
      result.code === "program_ready" ? "ok" : required ? "error" : "warn",
      result.code, { ...(result.version ? { version: result.version } : {}), usedBy, ...(id === "bw" && result.code !== "program_ready" ? { command: INSTALL_COMMAND } : {}), attention: required && result.code !== "program_ready" });
    program("bw", bwProgram, usesBw || bwConfigured, ["vault"]);
    const python = findPythonBin(config, null, p => fs.existsSync(p));
    const results = await Promise.all([probe("git"), probe("code"), python ? probe(python) : Promise.resolve({ code: "program_missing" })]);
    program("git", results[0], requiredGit, ["repos"]);
    program("code", results[1], false, ["editor"]);
    program("python", results[2], Boolean(config.networkTools.servicePython), ["launcher"]);
    try {
      const range = readJSON(path.join(config.serverDir, "package.json")).engines.node;
      add("node", "programs", satisfies(nodeVersion, range) ? "ok" : "error", satisfies(nodeVersion, range) ? "program_ready" : "node_unsupported",
        { version: versionOf(nodeVersion), usedBy: ["lintaya"] });
    } catch { add("node", "programs", "error", "check_failed", { usedBy: ["lintaya"] }); }

    if (!usesBw) add("vault", "modules", bwConfigured ? "warn" : "off", "vault_demo");
    else if (bwProgram.code !== "program_ready") add("vault", "modules", "error", "BW_CLI_NOT_INSTALLED");
    else {
      // The vault owns serialization and timeout; never run a second CLI here.
      const rawStatus = await readCliStatus(() => vault.readDoctorStatus());
      const cli = rawStatus && typeof rawStatus === "object" ? rawStatus : { status: "error" };
      let code;
      if (cli.error) {
        code = classifyVaultUnlockFailure(new Error(cli.error)).code;
        if (code === "WRONG_MASTER_PASSWORD") code = "vault_status_failed";
      } else if (cli.status === "unauthenticated") code = "VAULT_CLI_NOT_LOGGED_IN";
      else if (!["locked", "unlocked"].includes(cli.status)) code = "vault_status_failed";
      else {
        const health = await Promise.resolve().then(() => healthCheck(serverUrlOf({
          serverUrl: kvGet("connector-config-bw")?.value?.serverUrl || cli.serverUrl,
        })))
          .catch(() => ({ ok: false, error: "ECONNREFUSED" }));
        if (!health.ok) {
          code = classifyVaultUnlockFailure(new Error(health.error || "ECONNREFUSED")).code;
          if (code === "WRONG_MASTER_PASSWORD") code = "VAULT_SERVER_UNREACHABLE";
        } else code = vault.vaultSession.unlocked && cli.status === "unlocked" ? "vault_ready" : "vault_locked";
      }
      add("vault", "modules", code === "vault_ready" ? "ok" : code === "vault_locked" ? "warn" : "error", code,
        { attention: code !== "vault_ready" && code !== "vault_locked" });
    }
    // Use ordinal identities: connection IDs/names can contain personal data.
    const knownTypes = ["gitlab", "github", "bitbucket", "bw", "vcenter", "plane", "portainer", "outlook-local", "outlook", "cloudflare", "linkedin", "anthropic", "outline", "ucsm", "qportal", "lintaya-remote"];
    const seen = {};
    Object.entries(connectors).forEach(([id, c], index) => {
      const type = knownTypes.find(name => id === name || (id.startsWith(name) && /^[0-9]+$/.test(id.slice(name.length)))) || "generic";
      seen[type] = (seen[type] || 0) + 1;
      const code = !c.configured ? "connector_off" : c.status === "ok" ? "connector_ready"
        : c.status ? "connector_failed" : "connector_untested";
      add(`connector-${index + 1}`, "modules", !c.configured ? "off" : c.status === "ok" ? "ok" : c.status ? "error" : "warn", code,
        { params: { number: seen[type], type } });
    });
    try {
      const configured = humanApproval.isConfigured();
      add("approval", "lintaya", configured ? "ok" : "warn", configured ? "approval_ready" : "approval_missing",
        configured ? {} : { command: APPROVAL_COMMAND });
    } catch { add("approval", "lintaya", "error", "check_failed", { command: APPROVAL_COMMAND }); }
    try {
      const wanted = readJSON(path.join(config.serverDir, "package-lock.json")).packages;
      const installed = readJSON(path.join(config.serverDir, "node_modules/.package-lock.json")).packages;
      if (!wanted || !installed) throw new Error("invalid-lock");
      const supports = (values, value) => !values || (!values.includes(`!${value}`) && (values.every(v => v.startsWith("!")) || values.includes(value)));
      const mismatches = Object.entries(wanted).filter(([key, pkg]) => key && supports(pkg.os, platform) && supports(pkg.cpu, arch) && (
        installed[key] ? installed[key].version !== pkg.version : !pkg.optional
      ));
      for (const key of Object.keys(installed)) if (key && !wanted[key]) mismatches.push([key]);
      add("packages", "lintaya", mismatches.length ? "error" : "ok", mismatches.length ? "packages_mismatch" : "packages_ready",
        mismatches.length ? { params: { count: mismatches.length }, command: INSTALL_COMMAND } : {});
    } catch { add("packages", "lintaya", "error", "packages_unreadable", { command: INSTALL_COMMAND }); }
    // Is a newer Lintaya published? Off unless asked for, and then only a warn:
    // having no internet, or GitHub being down, is not a fault in this install,
    // so it never becomes an error. "off" carries no attention, so a user who
    // never turned this on is never nagged by it.
    if (versionCheck) {
      try {
        const result = await versionCheck.check(appVersion);
        const status = { off: "off", current: "ok", outdated: "warn", unknown: "warn" }[result.state] || "warn";
        add("version", "lintaya", status, `version_${result.state}`, {
          ...(result.current ? { version: result.current } : {}),
          ...(result.latest ? { params: { latest: result.latest, current: result.current } } : {}),
        });
      } catch { add("version", "lintaya", "warn", "version_unknown"); }
    }
    const summary = { ok: 0, warn: 0, error: 0, off: 0 };
    for (const c of checks) summary[c.status]++;
    report = { checkedAt: new Date(clock()).toISOString(), running: false, summary, checks, attention: checks.some(c => c.attention) };
    return report;
  }

  function run() {
    if (!pending) pending = Promise.resolve().then(check).catch(() => {
      // Do not propagate raw errors into HTTP or scheduled-task logs.
      report = { checkedAt: new Date(clock()).toISOString(), running: false, attention: true,
        summary: { ok: 0, warn: 0, error: 1, off: 0 }, checks: [{ id: "doctor", group: "lintaya", status: "error", code: "check_failed", attention: true }] };
      return report;
    }).finally(() => { pending = null; });
    return pending;
  }
  function start() {
    if (startupTimer || interval) return;
    startupTimer = later(() => { void run(); }, 3000);
    startupTimer.unref?.();
    interval = repeat(() => { void run(); }, 15 * 60 * 1000);
    interval.unref?.();
  }
  function stop() { cancel(startupTimer); stopRepeat(interval); startupTimer = interval = null; }
  return { run, getReport: () => ({ ...report, running: Boolean(pending) }), start, stop };
}

module.exports = { createDoctor, satisfiesNodeEngines };
