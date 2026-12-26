const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { register } = require("./index");
const { isLocalRequest } = require("../../../routes/local-terminal");
const { createHumanApproval, writeApprovalPassword } = require("../../../core/services/human-approval");

const dir = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "herdr-control-"));
const file = path.join(dir, "approval.json");
const human = createHumanApproval({ file });
let approval;
before(async () => {
  process.env.LINTAYA_HERDR_BIN = path.join(dir, "fake.exe");
  writeApprovalPassword(file, "fixture password");
  approval = (await human.unlock("fixture password")).token;
});
after(() => fs.rmSync(dir, { recursive: true, force: true }));

const message = (text = "private message") => ({ createdMs: 123, text, requestId: randomUUID() });
const submit = sendId => ({ createdMs: 123, sendId, requestId: randomUUID() });

function setup() {
  const routes = new Map(), calls = [], logs = [];
  const app = {};
  for (const method of ["get", "post"]) {
    app[method] = (url, ...handlers) => routes.set(method + url, handlers);
  }
  const agent = { state: "live", created_ms: 123, address: "t2", turn: 4, status: { app: "codex", state: "idle" },
    foreground: { name: "node.exe", argv: ["node", "C:\\npm\\node_modules\\@openai\\codex\\bin\\codex.js", "private prompt"] },
    name: "fixer", argv: ["private argument"], title: "private title", cwd: "/private/folder" };
  const fake = {
    enabled: true, active: true, agent, calls, logs, answers: {
      server: { pid: 3 }, get: agent, send: { started: true, status: "working", turn: 4 },
      interrupt: { key: "private", outcome: "stopped" }, read: { text: "screen" }, ls: { terminals: [] },
    },
  };
  const execFile = (file, args, options, cb) => {
    assert.ok(["server", "ls", "get", "read", "send", "interrupt"].includes(args[0]));
    assert.ok(args.every(a => !["keys", "--force", "kill", "rm", "run"].includes(a)));
    assert.equal(options.shell, false);
    calls.push({ args, options });
    const value = fake.answers[args[0]];
    if (typeof value === "function") return value(cb);
    cb(null, JSON.stringify(value));
  };
  const auth = (req, res, next) => req.headers.authorization ? next() : res.status(401).json({});
  const control = { get enabled() { return fake.enabled; }, isLocalRequest,
    requireHuman: human.requireHuman({ sendAppError: (res, e) => res.status(e.status).json({ code: e.code }) }),
    record: (...args) => logs.push(args) };
  register({ app, requireAuth: auth, herdrControl: control, execFile, connectorLog: (...args) => logs.push(args),
    kvGet: () => ({ value: { enabled: fake.active } }), kvSet() {} });
  fake.call = async (action, body, opts = {}) => {
    const root = "/api/connectors/herdr/agents";
    const route = action === "list" ? root : root + "/:address" + (action === "state" ? "" : "/" + action);
    const handlers = routes.get((["state", "screen", "list"].includes(action) ? "get" : "post") + route);
    assert.equal(handlers[0], auth);
    const headers = { host: "localhost", authorization: "fixture", "x-lintaya-approval": approval, ...opts.headers };
    const req = { headers, get: k => headers[k.toLowerCase()], params: { address: opts.address ?? "t2" },
      socket: { remoteAddress: opts.ip || "127.0.0.1" }, query: opts.query || {}, body };
    const res = { code: 200, status(n) { this.code = n; return this; }, set(k, v) { this[k] = v; }, json(v) { this.data = v; } };
    let i = 0, completion;
    const next = () => {
      const handler = handlers[i++];
      if (i === handlers.length) completion = handler(req, res);
      else handler(req, res, next);
    };
    next();
    await completion;
    return res;
  };
  fake.commands = name => calls.filter(c => c.args[0] === name);
  return fake;
}

test("panel operations stay outside the Action Registry and MCP", () => {
  const actions = [];
  require("./actions").registerHerdrActions({ registry: { registerAction: a => actions.push([a.id, a.effect]) } });
  assert.deepEqual(actions, [["status", "read"], ["sync", "read"], ["guide", "read"]]);
  const mcp = fs.readFileSync(path.join(__dirname, "../../../mcp-server.js"), "utf8");
  assert.doesNotMatch(mcp, /name:\s*["']herdr[_-]|connectors\/herdr\/agents/i);
});

test("all five controls require auth, both switches, local origin and human approval before any command", async () => {
  const f = setup();
  for (const action of ["state", "screen", "send", "submit", "interrupt"]) {
    const invoke = opts => f.call(action, message(), opts);
    assert.equal((await invoke({ headers: { authorization: "" } })).code, 401);
    for (const opts of [{ headers: { "x-lintaya-approval": "" } }, { headers: { "x-actor": "agent" } },
      { ip: "192.0.2.1" }, { headers: { "x-forwarded-for": "127.0.0.1" } }, { headers: { origin: "https://example.test" } }]) {
      assert.equal((await invoke(opts)).code, 403);
    }
    for (const flag of ["enabled", "active"]) {
      f[flag] = false;
      assert.equal((await invoke()).code, 403);
      f[flag] = true;
    }
    for (const address of ["t0", "t01", "t12345678", "t1B", "test", "machine/t2", "reviewer", "-h"]) {
      assert.equal((await invoke({ address })).code, 400);
    }
  }
  assert.equal(f.calls.length, 0);
  assert.deepEqual((await f.call("list")).data.control, { enabled: true, local: true });
  f.enabled = false;
  assert.deepEqual((await f.call("list", null, { ip: "192.0.2.1" })).data.control, { enabled: false, local: false });
});

test("only one line, no controls, 2000 characters maximum", async () => {
  const f = setup();
  for (const text of [" ", "a\n", "\rtest", "a\tb", "a\x1b", "\u2028a", "x".repeat(2001)]) {
    assert.equal((await f.call("send", message(text))).code, 400);
  }
  assert.equal((await f.call("send", { ...message(), requestId: "bad" })).code, 400);
  assert.equal(f.calls.length, 0);
});

test("state and delivery are allowlisted, command arguments are fixed and logs contain no private fields", async () => {
  const f = setup();
  assert.deepEqual((await f.call("state")).data, { createdMs: 123, turn: 4, status: "idle", kind: null, client: "codex", name: "fixer", late: null, busy: false, unconfirmed: null });
  for (const state of ["idle", "done"]) {
    f.agent.status.state = state;
    const r = await f.call("send", message("  -h private  "));
    assert.deepEqual(r.data, { result: "started", reason: null, turn: 4, status: "working" });
    const { args, options } = f.commands("send").at(-1);
    assert.deepEqual(args, ["send", ...(state === "idle" ? ["--if", "idle"] : []), "--json", "t2", "--", "-h private"]);
    assert.equal(options.timeout, 75000);
  }
  assert.equal(f.logs.length, 2);
  assert.doesNotMatch(JSON.stringify(f.logs), /private/);
  for (const { options } of f.calls) {
    assert.equal(options.env.LINTAYA_TOKEN, undefined);
  }
});

test("closed Herdr, shell, stale terminal, blocked, busy or unknown status cannot receive text", async () => {
  const f = setup();
  f.answers.server = { pid: null };
  assert.equal((await f.call("send", message())).code, 503);
  assert.deepEqual(f.calls.map(c => c.args), [["server", "status", "--json"]]);
  f.answers.server = { pid: 1 };
  for (const patch of [{ created_ms: 456 }, { state: "finished" }, { address: "t3" }, { status: null },
    { status: { app: "bash", state: "idle" } }, ...["working", "blocked", "other"].map(state => ({ status: { app: "codex", state } }))]) {
    f.answers.get = { ...f.agent, ...patch };
    assert.equal((await f.call("send", message())).code, 409);
  }
  assert.equal(f.commands("send").length, 0);
});

test("no retry for false, null, help, timeout or explicit refusal", async () => {
  for (const [answer, expected] of [[{ started: false }, "unconfirmed"], [{ started: null }, "unconfirmed"],
    [cb => cb(null, "Usage: private"), "unconfirmed"], [cb => cb({ killed: true }), "unconfirmed"],
    [cb => cb({ code: 9 }), "refused"], [cb => cb({ code: 10 }), "refused"]]) {
    const f = setup();
    f.answers.send = answer;
    const body = message();
    const r = await f.call("send", body);
    assert.equal(r.data.result, expected);
    assert.deepEqual((await f.call("send", body)).data, r.data);
    assert.equal(f.commands("send").length, 1);
  }
});

test("single flight per agent and per request, including manual Enter", async () => {
  const f = setup();
  for (const action of ["send", "submit"]) {
    const started = Promise.withResolvers();
    f.answers.send = cb => started.resolve(cb);
    const body = action === "send" ? message() : submit(f.id);
    const first = f.call(action, body);
    const finish = await started.promise;
    const same = f.call(action, body);
    assert.equal((await f.call("send", message())).data.code, "HERDR_BUSY");
    finish(null, '{"started":false,"turn":4}');
    assert.deepEqual((await first).data, (await same).data);
    assert.deepEqual((await f.call(action, body)).data, (await first).data);
    f.id = body.requestId;
  }
  assert.deepEqual(f.commands("send")[1].args, ["send", "--if", "idle", "--json", "t2", "--", ""]);
  assert.equal(f.commands("send").length, 2);
});

test("manual Enter requires the latest unconfirmed message, matching turn, terminal and ready state", async () => {
  for (const mode of ["missing", "confirmed", "old", "used", "turn", "blocked", "changed", "done"]) {
    const f = setup(), body = message();
    if (mode !== "confirmed") f.answers.send = { started: false };
    if (mode !== "missing") await f.call("send", body);
    if (mode === "old") await f.call("send", { ...message(), boxEmpty: true });
    if (mode === "used") await f.call("submit", submit(body.requestId));
    if (mode === "turn") f.agent.turn++;
    if (mode === "changed") f.agent.created_ms++;
    if (mode === "blocked" || mode === "done") f.agent.status.state = mode;
    const count = f.commands("send").length;
    f.answers.send = { started: true };
    const r = await f.call("submit", submit(body.requestId));
    if (mode === "done") {
      assert.equal(r.data.result, "started");
      assert.deepEqual(f.commands("send").at(-1).args, ["send", "--json", "t2", "--", ""]);
    } else {
      assert.equal(r.code, 409, mode);
      assert.equal(f.commands("send").length, count);
    }
  }
});

test("an agent that went back to its shell, or cannot be seen, never receives text", async () => {
  const f = setup(), body = message();
  f.answers.send = { started: false };
  await f.call("send", body);
  const argv = f.agent.foreground.argv;
  for (const [name, args] of [["powershell.EXE", argv], ["C:\\Windows\\powershell.exe", argv], ["bash"], ["", argv], [undefined, argv],
    ["herdr-core.exe", argv], ["vim", ["vim", "codex/notes.md"]], ["claude.exe"], ["node.exe"], ["node.exe", ["node", "server.js", "codex"]],
    ["node.exe", ["node", "C:\\codex-projects\\web\\server.js"]], ["node", ["node", "/srv/codex/node_modules/vite/bin/vite.js"]]]) {
    f.agent.foreground = { name, argv: args };
    assert.equal((await f.call("state")).data.status, "exited");
    assert.equal((await f.call("send", { ...message(), boxEmpty: true })).code, 409, name);
    assert.equal((await f.call("submit", submit(body.requestId))).code, 409, name);
  }
  f.agent.foreground = undefined;
  assert.equal((await f.call("state")).data.status, "exited");
  assert.equal(f.commands("send").length, 1);
});

test("addresses may carry letters, and a name that looks like one is not enough", async () => {
  const f = setup();
  assert.equal((await f.call("state", null, { address: "t1b" })).data.code, "HERDR_AGENT_CHANGED");
  f.agent.address = "t1b";
  assert.equal((await f.call("send", message(), { address: "t1b" })).data.result, "started");
});

test("the agent itself is recognized by its program or its script", async () => {
  const f = setup();
  for (const [app, name, script] of [["codex", "codex.exe"], ["claude-code", "claude.exe"], ["claude-code", "/usr/bin/claude"],
    ["qodercli", "qodercli.exe"], ["opencode", "opencode"], ["claude-code", "node", "/lib/node_modules/@anthropic-ai/claude-code/cli.js"],
    ["codex", "node", "/usr/local/bin/codex"]]) {
    f.agent.status.app = app;
    f.agent.foreground = { name, argv: [name, ...(script ? ["--no-warnings", script] : [])] };
    assert.equal((await f.call("state")).data.status, "idle", app + " " + name);
  }
});

test("a message that starts late is reported until the next one, also if the turn moved during the send", async () => {
  const f = setup(), body = message();
  f.answers.send = { started: false, turn: 5 };
  assert.equal((await f.call("send", body)).data.turn, 4);
  assert.deepEqual((await f.call("state")).data.unconfirmed, { sendId: body.requestId });
  f.agent.turn = 5;
  f.agent.status.state = "working";
  await f.call("send", message());
  f.agent.status.state = "idle";
  const { late, unconfirmed } = (await f.call("state")).data;
  assert.deepEqual([late, unconfirmed], [body.requestId, null]);
  f.answers.send = { started: true };
  await f.call("send", message());
  assert.equal((await f.call("state")).data.late, null);
});

test("a full memory never forgets an unconfirmed message", async () => {
  const f = setup();
  f.answers.send = { started: false };
  await f.call("send", message());
  f.answers.send = { started: true };
  f.answers.get = { ...f.agent, address: "t3" };
  for (let i = 0; i < 120; i++) await f.call("send", message(), { address: "t3" });
  f.answers.get = f.agent;
  assert.equal((await f.call("send", message())).data.code, "HERDR_UNCONFIRMED");
});

test("an unconfirmed message blocks the next one until the box is declared empty or the turn moves", async () => {
  const f = setup(), body = message();
  f.answers.send = { started: false };
  await f.call("send", body);
  assert.deepEqual((await f.call("state")).data.unconfirmed, { sendId: body.requestId });
  for (const boxEmpty of [undefined, false, "true"]) {
    assert.equal((await f.call("send", { ...message(), boxEmpty })).data.code, "HERDR_UNCONFIRMED");
  }
  assert.deepEqual((await f.call("state")).data.unconfirmed, { sendId: body.requestId });
  assert.equal(f.commands("send").length, 1);
  f.answers.send = cb => cb({ code: 9 });
  assert.equal((await f.call("submit", submit(body.requestId))).data.result, "refused");
  assert.deepEqual((await f.call("state")).data.unconfirmed, { sendId: body.requestId });
  f.answers.send = { started: true };
  assert.equal((await f.call("send", { ...message(), boxEmpty: true })).data.result, "started");
  assert.equal((await f.call("state")).data.unconfirmed, null);
  f.answers.send = { started: false };
  await f.call("send", message());
  f.agent.turn++;
  assert.equal((await f.call("state")).data.unconfirmed, null);
  assert.equal((await f.call("send", message())).code, 200);
});

test("a slow or starting terminal is not reported as another terminal", async () => {
  const f = setup();
  f.answers.get = cb => cb({ killed: true });
  assert.deepEqual([(await f.call("state")).code, (await f.call("state")).data.code], [503, "herdr.timeout"]);
  f.answers.get = { ...f.agent, status: null };
  assert.equal((await f.call("state")).data.code, "HERDR_STARTING");
  f.answers.get = cb => cb({ code: 3 }, "", '{"error":{"kind":"not_found"}}');
  assert.equal((await f.call("state")).data.code, "HERDR_AGENT_CHANGED");
});

test("interrupt only affects the matching working agent", async () => {
  const f = setup();
  const body = { createdMs: 123 };
  assert.equal((await f.call("interrupt", body)).code, 409);
  f.agent.status.state = "working";
  assert.equal((await f.call("interrupt", { createdMs: 456 })).code, 409);
  assert.deepEqual((await f.call("interrupt", body)).data, { outcome: "stopped" });
  assert.deepEqual(f.commands("interrupt").map(c => c.args), [["interrupt", "--json", "--timeout", "5", "t2"]]);
});

test("screen is plain text, bounded and never cached or logged", async () => {
  const f = setup();
  assert.equal((await f.call("screen", null, { query: { createdMs: 124 } })).code, 409);
  assert.equal(f.commands("read").length, 0);
  f.answers.read = { text: "a\x1b[31mb\x1b[0m\x1b]0;title\x07c" };
  assert.equal((await f.call("screen", null, { query: { createdMs: 123 } })).data.text, "abc");
  f.answers.read = { text: "x".repeat(42000) + "\x1b[31mhello\x1b[0m\r\n\t\x07" };
  const r = await f.call("screen", null, { query: { createdMs: 123 } });
  assert.equal(r["Cache-Control"], "no-store");
  assert.equal(r.data.text.length, 40000);
  assert.ok(r.data.text.endsWith("hello\n\t"));
  assert.deepEqual(f.commands("read")[1].args, ["read", "--json", "--lines", "200", "t2"]);
  assert.equal(f.logs.length, 0);
});
