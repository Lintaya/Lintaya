const test = require("node:test");
const assert = require("node:assert/strict");
const { binary, createReader } = require("./client");

// These tests never run it; they must not depend on Herdr being installed.
process.env.LINTAYA_HERDR_BIN = require("node:path").resolve("hc.exe");
const { register } = require("./index");

// Answers the check that Herdr is open, so each test only deals with the list.
const open = list => (file, args, options, cb) =>
  args[0] === "server" ? cb(null, '{"pid":1}') : list(file, args, options, cb);

function setup(execFile) {
  const routes = new Map(), values = new Map(), logs = [];
  const requireAuth = () => {};
  const app = {};
  for (const method of ["get", "post"]) {
    app[method] = (url, auth, handler) => {
      assert.equal(auth, requireAuth);
      routes.set(method + " " + url, handler);
    };
  }
  register({ app, requireAuth, execFile, connectorLog: (...args) => logs.push(args),
    kvGet: key => ({ value: values.get(key) }), kvSet: (key, value) => values.set(key, value) });
  async function call(path, body) {
    const res = { code: 200, status(code) { this.code = code; return this; }, json(data) { this.data = data; } };
    await routes.get((body ? "post" : "get") + " /api/connectors/herdr/" + path)({ body }, res);
    return res;
  }
  assert.equal(routes.size, 5);
  return { call, values, logs };
}

test("all Herdr routes require auth and disabled reads never start a process", async t => {
  const run = t.mock.fn();
  const { call } = setup(run);
  assert.equal((await call("config")).data.enabled, false);
  assert.equal((await call("agents")).data.enabled, false);
  for (const op of ["sync", "test"]) assert.equal((await call(op, {})).code, 400);
  assert.equal(run.mock.callCount(), 0);
});

test("configuration cannot change executable or arguments, even through stored extra fields", async t => {
  const run = t.mock.fn(open((file, args, opts, cb) => cb(null, '{"terminals":[]}')));
  const { call, values } = setup(run);
  const bad = { enabled: true, path: "untrusted.exe", args: ["unsafe"] };
  assert.equal((await call("config", bad)).code, 400);
  assert.equal((await call("config", { enabled: true })).code, 200);
  assert.deepEqual(values.get("connector-config-herdr"), { enabled: true });
  values.set("connector-config-herdr", bad);
  assert.deepEqual((await call("config")).data, { configured: true, enabled: true });
  for (const op of ["test", "sync"]) assert.equal((await call(op, bad)).data.ok, true);
  // Nested synchronous mocks are recorded inner first, so order says nothing here.
  assert.deepEqual(run.mock.calls.map(c => c.arguments[1].join(" ")).sort(), ["ls --json", "server status --json"]);
  for (const { arguments: [file, , options] } of run.mock.calls) {
    assert.notEqual(file, bad.path);
    assert.equal(options.shell, false);
    assert.equal(options.windowsHide, true);
    assert.equal(options.timeout, 5000);
    assert.ok(options.maxBuffer <= 262144);
  }
  await call("config", { enabled: false });
  assert.equal((await call("agents")).data.enabled, false);
});

test("simultaneous authenticated reads share a single Windows-style snapshot", async t => {
  let finish;
  const run = t.mock.fn(open((file, args, opts, cb) => { finish = cb; }));
  const { call } = setup(run);
  await call("config", { enabled: true });
  const first = call("agents");
  const second = call("agents");
  assert.equal(run.mock.callCount(), 2);
  finish(null, JSON.stringify({ terminals: [{ state: "live", agent: "codex", status: "blocked" }] }));
  const result = await first;
  assert.equal(result.data.agents[0].status, "blocked");
  assert.deepEqual((await second).data, result.data);
});

test("Windows prefers the installed binary and shortens only the user's own folder", async () => {
  const read = createReader({
    platform: "win32", home: "C:\\Users\\demo", env: { LOCALAPPDATA: "C:\\Local" }, exists: () => true,
    run: open((file, args, opts, cb) => {
      assert.equal(file, "C:\\Local\\Programs\\herdr-core\\hc.exe");
      cb(null, JSON.stringify({ terminals: [
        { state: "live", agent: "qodercli", cwd: "c:\\users\\Demo\\project" },
        { state: "live", agent: "cursor", cwd: "C:\\Users\\demo2" },
      ] }));
    }),
  });
  assert.deepEqual((await read(true)).agents.map(a => a.folder), ["~\\project", "C:\\Users\\demo2"]);
});

test("Windows only accepts absolute executable overrides", () => {
  const resolve = file => binary({ LINTAYA_HERDR_BIN: file }, "C:\\home", "win32", () => false);
  for (const file of ["hc.exe", "C:\\hc.cmd", "C:\\hc.BAT"]) assert.equal(resolve(file), null);
  assert.equal(resolve("C:\\hc.exe"), "C:\\hc.exe");
  assert.equal(resolve(""), null);
});

test("PATH is resolved to an absolute file, never the current directory", () => {
  const env = { PATH: ".;;C:\\tools" };
  assert.equal(binary(env, "C:\\home", "win32", file => !file.startsWith("C:\\home")), "C:\\tools\\hc.exe");
  assert.equal(binary({ PATH: ".:/opt/bin" }, "/home/demo", "linux", file => file === "/opt/bin/hc"), "/opt/bin/hc");
});

test("one concurrent query, two-second cache, clean environment and public agent fields only", async t => {
  let finish, clock = 0;
  const run = t.mock.fn(open((file, args, options, cb) => { finish = cb; }));
  const read = createReader({ run, home: "/home/demo", platform: "linux", now: () => clock,
    env: { LINTAYA_TOKEN: "private", PATH: "/bin" }, exists: file => file === "/bin/hc" });
  const first = read(true), second = read(true);
  assert.equal(run.mock.callCount(), 2);
  assert.deepEqual(run.mock.calls[0].arguments[2].env, { PATH: "/bin" });
  finish(null, JSON.stringify({ terminals: [
    { state: "live", agent: "powershell.exe" }, { state: "live", agent: "bash" },
    { state: "finished", agent: "codex", status: "done" },
    { state: "live", agent: "claude-code", cwd: "/home/demo/project", name: " review\n agent ", argv: "private", title: "private" },
    { state: "live", agent: "other", status: "future", cwd: "/home/demo2" },
  ] }));
  const result = await first;
  assert.deepEqual(await second, result);
  assert.deepEqual(result.agents, [
    { client: "claude-code", folder: "~/project", name: "review agent", address: "", where: "", status: null },
    { client: "other", folder: "/home/demo2", name: "", address: "", where: "", status: "unknown" },
  ]);
  clock = 1999;
  await read(true);
  assert.equal(run.mock.callCount(), 2);
  clock++;
  const third = read(true);
  assert.equal(run.mock.callCount(), 4);
  finish(null, '{"terminals":[]}');
  await third;
});

test("a closed Herdr is reported and never started", async t => {
  const answers = [
    [{ code: 5 }, "", '{"error":{"kind":"unavailable","message":"the core is not reachable","hint":"open Herdr"}}'],
    [null, '{"pid":null}', ""],
  ];
  for (const answer of answers) {
    const run = t.mock.fn((file, args, options, cb) => cb(...answer));
    assert.equal((await createReader({ run })(true)).errorCode, "herdr.closed");
    assert.deepEqual(run.mock.calls.map(c => c.arguments[1]), [["server", "status", "--json"]]);
  }
});

for (const [code, err, output] of [
  ["invalid", null, "{bad"], ["invalid", null, '{"terminals":[null]}'],
  ["missing", { code: "ENOENT" }], ["denied", { code: "EACCES" }],
  ["denied", { code: 1 }], ["timeout", { killed: true }],
]) {
  test("safe Herdr failure: " + code + " " + (err?.code || output || "timeout"), async () => {
    const { call, values, logs } = setup(open((file, args, options, cb) =>
      cb(err, output, '{"error":{"kind":"unavailable","message":"Access denied private"}}')));
    await call("config", { enabled: true });
    const result = await call("agents");
    assert.equal(result.data.errorCode, "herdr." + code);
    assert.equal(result.data.available, false);
    const response = await call("test", {});
    assert.equal(response.code, 502);
    assert.equal(values.get("connector-status-herdr").status, "error");
    assert.doesNotMatch(JSON.stringify([result, response, logs, ...values.values()]), /private/);
  });
}
