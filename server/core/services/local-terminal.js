// One interactive shell on the computer Lintaya runs on, for Agents → Terminal.
//
// Whoever holds it can do anything the user running Lintaya can, so the rules
// live here and in routes/local-terminal.js rather than in the screen: off
// unless the operator turns it on, a person with the approval password opens
// it, and only a browser on this same computer reaches it.
//
// The page that opens the session gets a random key and proves itself with it
// on the socket. The API token is not enough on purpose: every agent has it.
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { AppError } = require("../errors");

const REPLAY_CHARS = 256 * 1024;
const UNOPENED_MS = 30 * 1000;
const UNWATCHED_MS = 4 * 60 * 60 * 1000; // an agent can work for hours with nobody looking
const BUFFERED_MAX = 1024 * 1024;

// Lintaya's own settings, several of them secrets. A program started from the
// terminal has no use for them, and NODE_TLS_REJECT_UNAUTHORIZED would turn off
// certificate checks in every Node tool, coding agents included.
const PRIVATE_PREFIXES = ["LINTAYA_", "VAULT_", "BW_", "LITELLM_", "NETWORK_TOOLS_"];
const PRIVATE_NAMES = new Set(["HOST", "PORT", "NODE_ENV", "LOG_LEVEL", "AI_PROVIDER", "ANTHROPIC_API_KEY", "GIT_COMMIT_IDENTITY",
  "NODE_TLS_REJECT_UNAUTHORIZED", "VSCODE_WEB_PORT", "CODEX_PYTHON", "CLAUDECODE"]);

function shellEnv(env) {
  return Object.fromEntries(Object.entries(env).filter(([name]) => {
    const upper = name.toUpperCase();
    return !PRIVATE_NAMES.has(upper) && !PRIVATE_PREFIXES.some(prefix => upper.startsWith(prefix));
  }));
}

function shellCommand(platform, env) {
  if (platform !== "win32") return { file: env.SHELL || "/bin/sh", args: ["-l"] };
  const root = env.SystemRoot || env.SYSTEMROOT || "C:\\Windows";
  return { file: path.win32.join(root, "System32", "WindowsPowerShell", "v1.0", "powershell.exe"), args: ["-NoLogo"] };
}

const terminalError = (code, status, message) => new AppError(message, { code, status });
const digest = key => crypto.createHash("sha256").update(String(key)).digest();
// node-pty throws when the shell has just ended and nobody has been told yet.
const attempt = action => { try { action(); } catch { /* it had already ended */ } };
const clamp = (value, min, max, fallback) => (Number.isInteger(value) ? Math.min(max, Math.max(min, value)) : fallback);

function createLocalTerminal({
  enabled = false, env = process.env, platform = process.platform, home = os.homedir(),
  loadPty = () => require("node-pty"), now = Date.now, log = null,
  unopenedMs = UNOPENED_MS, unwatchedMs = UNWATCHED_MS,
} = {}) {
  let session = null;
  let pty; // undefined: not tried yet. null: missing on this computer.

  // An optional dependency: without it everything else in Lintaya still works.
  function driver() {
    if (pty !== undefined) return pty;
    try { pty = loadPty(); } catch (error) { pty = null; log?.warn("[terminal] node-pty is not available", { message: error.message }); }
    return pty;
  }

  const send = (ws, payload, done) => { if (ws?.readyState === 1) ws.send(JSON.stringify(payload), done); };
  const describe = () => (session ? { id: session.id, cwd: session.cwd, startedAt: session.startedAt, watched: Boolean(session.client) } : null);

  function end(target, payload) {
    if (session !== target) return;
    session = null;
    clearTimeout(target.timer);
    send(target.client, payload);
    target.client?.close();
    target.client = null;
    attempt(() => target.shell?.kill());
  }

  function endLater(target, ms) {
    clearTimeout(target.timer);
    target.timer = setTimeout(() => {
      if (target.client) return;
      log?.info("[terminal] closed with nobody watching");
      end(target, { type: "closed" });
    }, ms);
    target.timer.unref?.();
  }

  function find(id) {
    if (!session || session.id !== id) throw terminalError("TERMINAL_NOT_FOUND", 404, "The terminal is no longer open.");
    return session;
  }

  const holds = (id, key) => Boolean(session && session.id === id && typeof key === "string" && crypto.timingSafeEqual(digest(key), session.keyDigest));

  function newKey(target) {
    const key = crypto.randomBytes(32).toString("base64url");
    target.keyDigest = digest(key);
    return key;
  }

  function folder(value) {
    const cwd = typeof value === "string" ? value.trim() : "";
    let directory = false;
    try { directory = path.isAbsolute(cwd) && !cwd.includes("\0") && fs.statSync(cwd).isDirectory(); } catch { /* missing or unreadable */ }
    if (!directory) throw terminalError("TERMINAL_FOLDER_INVALID", 400, "The folder must be the full path of a folder that exists.");
    return path.resolve(cwd);
  }

  // The shell itself starts when the page connects, already at its real size,
  // so the first thing it draws is drawn once.
  function open({ cwd } = {}) {
    if (!enabled) throw terminalError("TERMINAL_DISABLED", 403, "The terminal is turned off.");
    if (!driver()) throw terminalError("TERMINAL_UNAVAILABLE", 503, "node-pty is not installed for this computer.");
    if (session) throw terminalError("TERMINAL_ALREADY_OPEN", 409, "A terminal is already open.");
    session = { id: crypto.randomUUID(), cwd: folder(cwd), startedAt: now(), shell: null, client: null, replay: "", timer: null, keyDigest: null };
    const key = newKey(session);
    endLater(session, unopenedMs);
    return { ...describe(), key };
  }

  // For a page that lost its key, for example after a reload. The old key, and
  // the page that was using it, stop working.
  function attach(id) {
    const target = find(id);
    const key = newKey(target);
    const previous = target.client;
    target.client = null;
    send(previous, { type: "moved" });
    previous?.close();
    endLater(target, target.shell ? unwatchedMs : unopenedMs);
    return { ...describe(), key };
  }

  function start(target, cols, rows) {
    const { file, args } = shellCommand(platform, env);
    target.shell = driver().spawn(file, args, { name: "xterm-256color", cols, rows, cwd: target.cwd, env: shellEnv(env) });
    target.shell.onData(data => {
      target.replay = (target.replay + data).slice(-REPLAY_CHARS);
      const ws = target.client;
      if (!ws) return;
      send(ws, { type: "data", data }, () => { if (target.paused && ws.bufferedAmount < BUFFERED_MAX / 2) { target.paused = false; attempt(() => target.shell?.resume()); } });
      if (!target.paused && ws.bufferedAmount > BUFFERED_MAX) { target.paused = true; attempt(() => target.shell.pause()); }
    });
    const { shell } = target;
    shell.onExit(({ exitCode }) => {
      target.shell = null;
      // On Windows node-pty keeps a thread alive after a shell that ended by
      // itself, until it is told to close.
      if (platform === "win32") attempt(() => shell.kill());
      end(target, { type: "exit", code: exitCode });
    });
  }

  function release(target, ws) {
    if (target.client !== ws) return;
    target.client = null;
    if (target.paused) { target.paused = false; attempt(() => target.shell?.resume()); }
    if (session === target) endLater(target, unwatchedMs);
  }

  // `ws` has said nothing we trust yet: this checks the key it presents.
  function connect(ws, { id, key, cols, rows } = {}) {
    if (!enabled || !holds(id, key)) return false;
    const target = session;
    const size = [clamp(cols, 20, 500, 80), clamp(rows, 5, 200, 24)];
    const previous = target.client;
    clearTimeout(target.timer);
    target.client = ws;
    if (previous) { send(previous, { type: "moved" }); previous.close(); }
    ws.on("close", () => release(target, ws));
    ws.on("message", raw => {
      if (target.client !== ws || !target.shell) return;
      let message;
      try { message = JSON.parse(raw); } catch { return; }
      if (message?.type === "data" && typeof message.data === "string") attempt(() => target.shell.write(message.data));
      if (message?.type === "resize") attempt(() => target.shell.resize(clamp(message.cols, 20, 500, 80), clamp(message.rows, 5, 200, 24)));
    });
    if (target.shell) {
      send(ws, { type: "ready", replay: target.replay });
      attempt(() => target.shell.resize(...size));
      return true;
    }
    send(ws, { type: "ready", replay: "" });
    try {
      start(target, ...size);
    } catch (error) {
      log?.error("[terminal] could not start the shell", { message: error.message });
      end(target, { type: "failed" });
    }
    return true;
  }

  return {
    isEnabled: () => enabled,
    isAvailable: () => enabled && Boolean(driver()),
    current: describe,
    home,
    open, attach, connect, holds,
    close(id) { end(find(id), { type: "closed" }); },
    shutdown() { if (session) end(session, { type: "closed" }); },
  };
}

module.exports = { createLocalTerminal, shellCommand, shellEnv };
