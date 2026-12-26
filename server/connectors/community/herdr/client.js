const { execFile } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { shellEnv } = require("../../sdk");

function binary(env, home, platform, exists) {
  const win = platform === "win32";
  const paths = win ? path.win32 : path.posix;
  if (env.LINTAYA_HERDR_BIN) {
    const file = env.LINTAYA_HERDR_BIN;
    const absolute = win ? /^(?:[a-z]:[\\/]|[\\/]{2})/i.test(file) : paths.isAbsolute(file);
    return absolute && (!win || /\.exe$/i.test(file)) ? file : null;
  }
  const name = win ? "hc.exe" : "hc";
  const candidates = [];
  if (win && env.LOCALAPPDATA) candidates.push(paths.join(env.LOCALAPPDATA, "Programs", "herdr-core", name));
  candidates.push(paths.join(home, ".local", "bin", name));
  // Resolve PATH here: Windows would otherwise try the current directory first.
  for (const dir of String(env.PATH || "").split(paths.delimiter)) {
    if (paths.isAbsolute(dir)) candidates.push(paths.join(dir, name));
  }
  return candidates.find(exists) || null;
}

const known = /^(?:claude(?:-code)?|codex|qoder(?:cli)?|gemini|cursor|opencode|copilot)(?:-cli)?(?:\.exe)?$/i;
const states = new Set(["idle", "working", "done", "blocked", "error"]);
const clean = value => typeof value === "string" ? value.replace(/[\s\x00-\x1f\x7f]+/g, " ").trim() : "";

function parseAgents(stdout, home, platform) {
  const { terminals } = JSON.parse(stdout);
  if (!Array.isArray(terminals)) throw new Error("invalid");
  const agents = [];
  const normalize = s => platform === "win32" ? s.replace(/\\/g, "/").toLowerCase() : s;
  const prefix = normalize(home);
  for (const row of terminals) {
    if (typeof row?.state !== "string") throw new Error("invalid");
    if (row.state !== "live") continue;
    const client = clean(row.agent);
    const status = clean(row.status);
    if (!status && !known.test(client)) continue;
    const cwd = typeof row.cwd === "string" ? row.cwd : "";
    const local = normalize(cwd);
    const folder = local === prefix || local.startsWith(prefix + "/") ? "~" + cwd.slice(home.length) : cwd;
    agents.push({
      address: clean(row.address), name: clean(row.name), client, folder: clean(folder),
      status: !status ? null : states.has(status) ? status : "unknown", where: clean(row.where),
    });
  }
  return agents;
}

function failure(err, stderr) {
  if (err.code === "ENOENT") return "herdr.missing";
  if (err.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") return "herdr.invalid";
  if (err.killed || err.code === "ETIMEDOUT") return "herdr.timeout";
  if (["EPERM", "EACCES"].includes(err.code)) return "herdr.denied";
  try {
    const { kind, message, hint } = JSON.parse(stderr).error;
    const reason = [kind, message, hint].map(clean).join(" ");
    if (/denied|permission|access|administrator|privilege|forbidden|elevated|os error 5\b/i.test(reason)) return "herdr.denied";
    if (kind === "unavailable") return "herdr.closed";
  } catch { return "herdr.invalid"; }
  return "herdr.timeout";
}

function withOpenHerdr({ run = execFile, env = process.env, home = os.homedir(), platform = process.platform,
  exists = fs.existsSync }, ready, fail) {
  const file = binary(env, home, platform, exists);
  if (!file) return fail("herdr.missing");
  const hc = (args, done, timeout = 5000) => run(file, args, {
    shell: false, windowsHide: true, timeout, maxBuffer: 256 * 1024, env: shellEnv(env),
  }, done);
  // Other commands can start Herdr. Check first without starting it.
  hc(["server", "status", "--json"], (err, stdout, stderr) => {
    if (err) return fail(failure(err, stderr));
    try {
      if (!Number.isInteger(JSON.parse(stdout).pid)) return fail("herdr.closed");
      ready(hc);
    } catch { fail("herdr.invalid"); }
  });
}

function createReader({ run = execFile, env = process.env, home = os.homedir(), platform = process.platform,
  exists = fs.existsSync, now = Date.now } = {}) {
  let pending, cached, expires = 0;
  const result = (enabled, agents = [], errorCode = null) => ({
    enabled, available: enabled && !errorCode, agents, checkedAt: new Date(now()).toISOString(), errorCode,
  });
  function query() {
    return new Promise(resolve => {
      const fail = code => resolve(result(true, [], code));
      withOpenHerdr({ run, env, home, platform, exists }, hc => {
        hc(["ls", "--json"], (err, stdout, stderr) => {
          if (err) return fail(failure(err, stderr));
          try { resolve(result(true, parseAgents(stdout, home, platform))); }
          catch { fail("herdr.invalid"); }
        });
      }, fail);
    });
  }
  return async function read(enabled) {
    if (enabled !== true) {
      cached = null;
      return result(false);
    }
    if (cached && now() < expires) return cached;
    if (!pending) {
      pending = query().catch(() => result(true, [], "herdr.invalid")).then(value => {
        cached = value;
        expires = now() + 2000;
        pending = null;
        return value;
      });
    }
    return pending;
  };
}

module.exports = { createReader, readAgents: createReader(), binary, failure, withOpenHerdr, known, states };
