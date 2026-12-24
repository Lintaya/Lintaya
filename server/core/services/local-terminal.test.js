const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { createLocalTerminal, shellCommand, shellEnv } = require("./local-terminal");

const home = os.tmpdir();

function fakePty() {
  const shells = [];
  return {
    shells,
    spawn(file, args, options) {
      const shell = { file, args, options, written: [], sizes: [], killed: 0, onData: fn => { shell.emit = fn; }, onExit: fn => { shell.exit = fn; },
        write: data => shell.written.push(data), resize: (...size) => shell.sizes.push(size), kill: () => { shell.killed += 1; }, pause() {}, resume() {} };
      shells.push(shell);
      return shell;
    },
  };
}
class FakeSocket extends EventEmitter {
  constructor() { super(); this.readyState = 1; this.bufferedAmount = 0; this.sent = []; }
  send(text, done) { this.sent.push(JSON.parse(text)); done?.(); }
  close() { if (this.readyState !== 1) return; this.readyState = 3; this.emit("close"); }
  say(message) { this.emit("message", JSON.stringify(message)); }
}
function setup(options = {}) {
  const pty = fakePty();
  return { pty, terminal: createLocalTerminal({ enabled: true, loadPty: () => pty, home, env: { PATH: "x" }, ...options }) };
}
const code = expected => error => error.code === expected;

test("it is off unless the operator turns it on, and says so when node-pty is missing", () => {
  assert.throws(() => createLocalTerminal({ loadPty: fakePty }).open({ cwd: home }), code("TERMINAL_DISABLED"));
  const without = createLocalTerminal({ enabled: true, loadPty: () => { throw new Error("no binary"); } });
  assert.equal(without.isAvailable(), false);
  assert.throws(() => without.open({ cwd: home }), code("TERMINAL_UNAVAILABLE"));
});

test("only the full path of an existing folder is accepted", () => {
  const { terminal } = setup();
  for (const cwd of [undefined, "", "server", path.join(home, "does-not-exist-lintaya"), __filename, `${home}\0`]) {
    assert.throws(() => terminal.open({ cwd }), code("TERMINAL_FOLDER_INVALID"));
  }
  assert.equal(terminal.current(), null, "a refused folder leaves nothing open");
});

test("the key opens the shell; the id alone does not", () => {
  const { terminal, pty } = setup();
  const { id, key } = terminal.open({ cwd: home });
  assert.throws(() => terminal.open({ cwd: home }), code("TERMINAL_ALREADY_OPEN"));
  assert.equal(JSON.stringify(terminal.current()).includes(key), false);
  for (const hello of [{}, { id }, { id, key: "wrong" }, { id: "other", key }]) assert.equal(terminal.connect(new FakeSocket(), hello), false);
  assert.equal(pty.shells.length, 0, "nothing starts before the right key");
  const ws = new FakeSocket();
  assert.equal(terminal.connect(ws, { id, key, cols: 120, rows: 9999 }), true);
  assert.deepEqual([pty.shells[0].options.cols, pty.shells[0].options.rows, pty.shells[0].options.cwd], [120, 200, path.resolve(home)]);
  ws.say({ type: "data", data: "codex\r" });
  ws.say({ type: "resize", cols: 90, rows: 30 });
  ws.emit("message", "not json");
  ws.say(null);
  assert.deepEqual([pty.shells[0].written, pty.shells[0].sizes], [["codex\r"], [[90, 30]]]);
  terminal.shutdown();
  assert.equal(pty.shells[0].killed, 1);
});

test("leaving the page keeps the shell, and coming back shows what happened meanwhile", () => {
  const { terminal, pty } = setup();
  const { id, key } = terminal.open({ cwd: home });
  const first = new FakeSocket();
  terminal.connect(first, { id, key });
  pty.shells[0].emit("one ");
  first.close();
  pty.shells[0].emit("two");
  assert.equal(terminal.current().watched, false);
  const second = new FakeSocket();
  assert.equal(terminal.connect(second, { id, key }), true);
  assert.deepEqual(second.sent[0], { type: "ready", replay: "one two" });
  assert.equal(pty.shells.length, 1);
  terminal.shutdown();
});

test("getting back in from another page replaces the key and the old page", () => {
  const { terminal, pty } = setup();
  const { id, key } = terminal.open({ cwd: home });
  const old = new FakeSocket();
  terminal.connect(old, { id, key });
  const again = terminal.attach(id);
  assert.deepEqual([old.sent.at(-1).type, old.readyState], ["moved", 3]);
  old.say({ type: "data", data: "late" });
  assert.deepEqual(pty.shells[0].written, [], "the old page can no longer type");
  assert.equal(terminal.connect(new FakeSocket(), { id, key }), false);
  assert.equal(terminal.connect(new FakeSocket(), { id, key: again.key }), true);
  terminal.shutdown();
});

test("it ends when the shell exits, when the person closes it, and when nobody comes back", async () => {
  const { terminal, pty } = setup({ unopenedMs: 20, unwatchedMs: 20 });
  const wait = () => new Promise(resolve => setTimeout(resolve, 60));
  let opened = terminal.open({ cwd: home });
  let ws = new FakeSocket();
  terminal.connect(ws, opened);
  pty.shells[0].exit({ exitCode: 3 });
  assert.deepEqual([ws.sent.at(-1), terminal.current()], [{ type: "exit", code: 3 }, null]);

  opened = terminal.open({ cwd: home });
  terminal.connect(new FakeSocket(), opened);
  pty.shells[1].resize = () => { throw new Error("Cannot resize a pty that has already exited"); };
  ws = new FakeSocket();
  terminal.connect(ws, opened);
  ws.say({ type: "resize", cols: 90, rows: 30 });
  terminal.close(opened.id);
  assert.deepEqual([pty.shells[1].killed, terminal.current()], [1, null]);
  assert.throws(() => terminal.close(opened.id), code("TERMINAL_NOT_FOUND"));

  terminal.open({ cwd: home });
  await wait();
  assert.equal(terminal.current(), null, "never connected");
  opened = terminal.open({ cwd: home });
  ws = new FakeSocket();
  terminal.connect(ws, opened);
  await wait();
  assert.ok(terminal.current(), "a watched terminal does not expire");
  ws.close();
  await wait();
  assert.deepEqual([terminal.current(), pty.shells.at(-1).killed], [null, 1]);
});

test("the shell never inherits Lintaya's own settings or secrets", () => {
  // Read from the source, so a setting added later cannot slip through.
  const config = fs.readFileSync(path.join(__dirname, "..", "config.js"), "utf8");
  const names = [...new Set([...config.matchAll(/\benv\.([A-Z][A-Z0-9_]+)/g)].map(match => match[1]))].filter(name => name !== "USERPROFILE");
  assert.ok(names.includes("LINTAYA_SECRET_KEY") && names.includes("BW_CLIENTSECRET"));
  const env = Object.fromEntries([...names, "GIT_COMMIT_IDENTITY", "BW_SESSION", "NODE_TLS_REJECT_UNAUTHORIZED", "Lintaya_Token"].map(name => [name, "private"]));
  assert.deepEqual(shellEnv({ ...env, Path: "bin", USERPROFILE: "home" }), { Path: "bin", USERPROFILE: "home" });
});

test("each system gets its own shell", () => {
  assert.match(shellCommand("win32", { SystemRoot: "D:\\Win" }).file, /^D:\\Win\\System32\\.*powershell\.exe$/);
  assert.deepEqual(shellCommand("linux", { SHELL: "/bin/bash" }), { file: "/bin/bash", args: ["-l"] });
  assert.equal(shellCommand("darwin", {}).file, "/bin/sh");
});
