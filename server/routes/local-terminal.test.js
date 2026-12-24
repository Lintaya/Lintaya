const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { WebSocket } = require("ws");
const { createApp, requireAuth } = require("../app");
const { AppError, sendAppError } = require("../core/errors");
const { createHumanApproval, writeApprovalPassword } = require("../core/services/human-approval");
const { createLocalTerminal } = require("../core/services/local-terminal");
const { registerLocalTerminalRoutes, isLocalRequest, TERMINAL_SOCKET_PATH } = require("./local-terminal");
const { registerSshRoutes } = require("./ssh");

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lintaya-terminal-"));
const file = path.join(dir, "approval.json");
writeApprovalPassword(file, "correct approval password");
const humanApproval = createHumanApproval({ file });
test.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

// A real server with both terminals, because they share the upgrade event.
async function setup(t, { enabled = true } = {}) {
  const app = createApp({ token: "test-token" });
  const httpServer = http.createServer(app);
  const localTerminal = createLocalTerminal({ enabled, home: dir, env: { ...process.env, LINTAYA_TOKEN: "must-not-leak" } });
  const actions = [];
  registerSshRoutes({ app, httpServer, requireAuth, kvGet: () => null, log: { info() {}, error() {}, warn() {} }, token: "test-token", serverDir: dir, SSHClient: class {}, lookupVaultPassword: async () => null, AppError, sendAppError });
  registerLocalTerminalRoutes({ app, httpServer, requireAuth, localTerminal, humanApproval, sendAppError, auditActivity: ({ action }) => (req, res, next) => { actions.push(action); next(); } });
  await new Promise(resolve => httpServer.listen(0, "127.0.0.1", resolve));
  const { port } = httpServer.address();
  t.after(async () => { localTerminal.shutdown(); httpServer.closeAllConnections(); await new Promise(resolve => httpServer.close(resolve)); });
  const { token } = await humanApproval.unlock("correct approval password");
  // Not fetch(): it does not let a test choose the Host header.
  const call = (method, url, { body, ...headers } = {}) => new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port, method, path: url, headers: { host: `localhost:${port}`, authorization: "Bearer test-token", "content-type": "application/json", ...headers } }, res => {
      let text = ""; res.on("data", part => { text += part; }); res.on("end", () => resolve({ status: res.statusCode, body: JSON.parse(text) }));
    });
    req.on("error", reject);
    req.end(body ? JSON.stringify(body) : undefined);
  });
  return { port, call, actions, approval: { "x-lintaya-approval": token } };
}

function socket(port, headers = { origin: `http://localhost:${port}`, host: `localhost:${port}` }, url = TERMINAL_SOCKET_PATH) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}${url}`, { headers });
  const messages = [];
  ws.on("message", raw => messages.push(JSON.parse(raw)));
  const outcome = new Promise(resolve => { ws.on("open", () => resolve("open")); ws.on("error", () => resolve("refused")); });
  const closed = new Promise(resolve => ws.on("close", resolve));
  return { ws, messages, outcome, closed, text: () => messages.map(message => message.data || message.replay || "").join("") };
}
async function until(check, what) {
  for (let i = 0; i < 200; i += 1) { if (check()) return; await new Promise(resolve => setTimeout(resolve, 100)); }
  assert.fail(`timed out: ${what}`);
}

test("opening needs the approval password, and an agent never can", async t => {
  const { call, approval, actions } = await setup(t);
  const body = { cwd: dir };
  assert.equal((await call("GET", "/api/terminal", { authorization: "" })).status, 401);
  assert.equal((await call("POST", "/api/terminal/session", { body })).status, 403);
  assert.equal((await call("POST", "/api/terminal/session", { body, "x-actor": "mcp" })).status, 403);
  assert.equal((await call("POST", "/api/terminal/session", { body, "x-actor": "mcp", ...approval })).status, 403);
  assert.deepEqual(actions, []);
  const opened = await call("POST", "/api/terminal/session", { body, ...approval });
  assert.equal(opened.status, 201);
  const { id, key } = opened.body.session;
  assert.equal((await call("POST", `/api/terminal/session/${id}/attach`)).status, 403);
  // The token alone, with or without saying who it is, cannot stop the work.
  for (const headers of [{}, { "x-actor": "mcp" }, { "x-terminal-key": "guess" }, { "x-actor": "mcp", "x-terminal-key": key }]) {
    assert.equal((await call("DELETE", `/api/terminal/session/${id}`, headers)).status, 403, JSON.stringify(headers));
  }
  assert.equal((await call("GET", "/api/terminal", { "x-actor": "mcp" })).body.session, undefined);
  const status = (await call("GET", "/api/terminal")).body;
  assert.deepEqual([status.session.id, "key" in status.session], [id, false]);
  assert.equal((await call("DELETE", `/api/terminal/session/${id}`, { "x-terminal-key": key })).status, 200, "the page that has it open");
  const again = (await call("POST", "/api/terminal/session", { body, ...approval })).body.session;
  assert.equal((await call("DELETE", `/api/terminal/session/${again.id}`, approval)).status, 200, "a person with the password");
  assert.deepEqual(actions, ["Abrir terminal", "Cerrar terminal", "Abrir terminal", "Cerrar terminal"]);
});

test("only a browser on this computer gets through, even with the password", async t => {
  const { port, call, approval } = await setup(t);
  const body = { cwd: dir };
  const outside = [{ host: "lintaya.example" }, { host: `192.0.2.7:${port}` }, { "x-forwarded-for": "192.0.2.7" }, { origin: "https://evil.example" }, { origin: "null" }, { origin: "http://localhost:1" }];
  for (const headers of outside) {
    const refused = await call("POST", "/api/terminal/session", { body, ...approval, ...headers });
    assert.deepEqual([refused.status, refused.body.code], [403, "TERMINAL_NOT_LOCAL"], JSON.stringify(headers));
    assert.equal((await call("GET", "/api/terminal", headers)).body.folders, undefined);
  }
  const host = `localhost:${port}`;
  for (const headers of [{ host }, { host, origin: "https://evil.example" }, { host: "evil.example", origin: "http://evil.example" }]) {
    assert.equal(await socket(port, headers).outcome, "refused", JSON.stringify(headers));
  }
  assert.equal(isLocalRequest({ socket: { remoteAddress: "192.0.2.7" }, headers: { host } }), false);
});

test("a socket without the key learns nothing, and SSH keeps its own", async t => {
  const { port, call, approval } = await setup(t);
  const { id } = (await call("POST", "/api/terminal/session", { body: { cwd: dir }, ...approval })).body.session;
  const guess = socket(port);
  assert.equal(await guess.outcome, "open");
  guess.ws.send(JSON.stringify({ id, key: "guess" }));
  await guess.closed;
  assert.deepEqual(guess.messages, [{ type: "refused" }]);
  assert.equal(await socket(port, undefined, "/api/other").outcome, "refused");
  assert.equal(await socket(port, undefined, "/api/ssh/terminal?token=wrong").outcome, "refused");
  const ssh = socket(port, undefined, "/api/ssh/terminal?token=test-token");
  await ssh.closed;
  assert.match(ssh.messages[0].msg, /SSH session not found/);
});

test("turned off, it answers nothing but that", async t => {
  const { port, call, approval } = await setup(t, { enabled: false });
  assert.deepEqual((await call("GET", "/api/terminal")).body, { enabled: false, local: true, available: false });
  assert.equal((await call("POST", "/api/terminal/session", { body: { cwd: dir }, ...approval })).body.code, "TERMINAL_DISABLED");
  assert.equal(await socket(port).outcome, "refused");
});

test("a real shell runs a command in the chosen folder, without Lintaya's secrets", async t => {
  const { port, call, approval } = await setup(t);
  if (!(await call("GET", "/api/terminal")).body.available) return t.skip("node-pty has no build for this computer");
  const { session } = (await call("POST", "/api/terminal/session", { body: { cwd: dir }, ...approval })).body;
  const page = socket(port);
  await page.outcome;
  page.ws.send(JSON.stringify({ id: session.id, key: session.key, cols: 200, rows: 30 }));
  page.ws.on("message", raw => { // what a terminal answers when asked where the cursor is
    if ((JSON.parse(raw).data || "").includes("\x1b[6n")) page.ws.send(JSON.stringify({ type: "data", data: "\x1b[1;1R" }));
  });
  await until(() => page.text().length > 0, "the first output");
  // The marker is computed, so its echo on the command line does not count.
  const command = process.platform === "win32"
    ? `Write-Output ("mark" + (40+2) + "[" + $env:LINTAYA_TOKEN + "]" + (Split-Path -Leaf $PWD))\r`
    : `echo "mark$((40+2))[$LINTAYA_TOKEN]$(basename "$PWD")"\r`;
  page.ws.send(JSON.stringify({ type: "data", data: command }));
  await until(() => page.text().includes(`mark42[]${path.basename(dir)}`), "the command's output");
  page.ws.send(JSON.stringify({ type: "data", data: "exit\r" }));
  await page.closed;
  assert.equal(page.messages.at(-1).type, "exit");
  assert.equal((await call("GET", "/api/terminal")).body.session, null);
});
