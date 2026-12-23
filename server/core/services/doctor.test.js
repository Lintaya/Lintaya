const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { createDoctor } = require("./doctor");

const secret = "person@example.test token-private C:\\Users\\Private\\secret";
function fixture(overrides = {}) {
  const files = {
    "package.json": { engines: { node: "^22.12.0 || ^24.0.0" } },
    "package-lock.json": { packages: { "": {}, "node_modules/example": { version: "1.0.0" } } },
    "node_modules/.package-lock.json": { packages: { "node_modules/example": { version: "1.0.0" } } },
    "node_modules/@bitwarden/cli/package.json": { version: "2026.9.1" },
  };
  const calls = [];
  const children = [];
  const spawn = (bin, args, options) => {
    calls.push({ bin, args, options });
    const child = new EventEmitter();
    child.stdout = new EventEmitter(); child.stderr = new EventEmitter();
    child.kill = () => { child.killed = true; child.emit("close", null); };
    children.push(child);
    process.nextTick(() => {
      child.stdout.emit("data", "version 2.3.4 " + secret);
      child.stderr.emit("data", secret);
      child.emit("close", 0);
    });
    return child;
  };
  const options = {
    config: { serverDir: "server", vault: {}, networkTools: { python: "python" } },
    vault: { VAULT_MODE: "bitwarden", vaultSession: { unlocked: true },
      withBwLock: task => task(), readDoctorStatus: async () => JSON.stringify({ status: "unlocked", userEmail: secret, serverUrl: secret }) },
    humanApproval: { isConfigured: () => true },
    getConnectorStatus: () => ({ bw: { configured: true, status: "ok", userEmail: secret, token: secret } }),
    fs: { existsSync: () => true, readFileSync: file => {
      const key = file.replaceAll("\\", "/").replace(/^server\//, "");
      if (!files[key]) throw Error(secret);
      return JSON.stringify(files[key]);
    } },
    spawn, healthCheck: async () => ({ ok: true }), clock: () => 1234, nodeVersion: "24.1.0", platform: "linux",
    ...overrides,
  };
  return { doctor: createDoctor(options), options, calls, children, files };
}

test("safe report, bundled CLI version without spawning, fixed version arguments and totals", async () => {
  const { doctor, calls } = fixture();
  assert.equal(doctor.getReport().checkedAt, null);
  const report = await doctor.run();
  assert.equal(report.checkedAt, new Date(1234).toISOString());
  assert.equal(report.attention, false);
  assert.equal(report.checks.find(c => c.id === "bw").version, "2026.9.1");
  assert.equal(calls.length, 3);
  for (const c of calls) { assert.deepEqual(c.args, ["--version"]); assert.equal(c.options.windowsHide, true); }
  assert.equal(Object.values(report.summary).reduce((a, b) => a + b), report.checks.length);
  assert.doesNotMatch(JSON.stringify(report), /person@|token-private|Private|userEmail|serverUrl/);
});

test("Windows starts the VS Code shim through a shell and a failing shell means it is missing", async () => {
  const { doctor, calls, children } = fixture({ platform: "win32" });
  const pending = doctor.run();
  while (children.length < 3) await new Promise(resolve => setImmediate(resolve));
  const index = calls.findIndex(c => c.bin === "code --version");
  assert.deepEqual(calls[index].args, []);
  assert.equal(calls[index].options.shell, true);
  assert.equal(calls.find(c => c.bin === "git").options.shell, false);
  assert.equal((await pending).checks.find(c => c.id === "code").code, "program_ready");

  const missing = fixture({ platform: "win32", spawn: bin => {
    const child = new EventEmitter();
    child.stdout = new EventEmitter(); child.stderr = new EventEmitter(); child.kill = () => {};
    process.nextTick(() => child.emit("close", 1));
    return child;
  } });
  const report = await missing.doctor.run();
  assert.equal(report.checks.find(c => c.id === "code").code, "program_missing");
  assert.equal(report.checks.find(c => c.id === "git").code, "program_failed");
});

for (const [state, code, status, attention] of [
  ["unlocked", "vault_ready", "ok", false],
  ["locked", "vault_locked", "warn", false],
  ["unauthenticated", "VAULT_CLI_NOT_LOGGED_IN", "error", true],
  ["unknown", "vault_status_failed", "error", true],
]) test(`Bitwarden ${state}`, async () => {
  const f = fixture(); let count = 0;
  f.options.vault.readDoctorStatus = async () => { count++; return JSON.stringify({ status: state, userEmail: secret }); };
  const report = await f.doctor.run();
  const vault = report.checks.find(c => c.id === "vault");
  assert.deepEqual([vault.code, vault.status, vault.attention], [code, status, attention]);
  assert.equal(count, 1);
});

for (const [failure, code] of [
  ["ENOENT", "BW_CLI_NOT_INSTALLED"], ["not logged in", "VAULT_CLI_NOT_LOGGED_IN"],
  ["ECONNREFUSED", "VAULT_SERVER_UNREACHABLE"], ["ETIMEDOUT", "VAULT_SERVER_UNREACHABLE"],
  ["self-signed certificate", "VAULT_SERVER_TLS_REJECTED"], [secret, "vault_status_failed"],
]) test(`Bitwarden CLI failure ${code}`, async () => {
  const f = fixture(); f.options.vault.readDoctorStatus = async () => { throw Error(failure + " " + secret); };
  const report = await f.doctor.run();
  assert.equal(report.checks.find(c => c.id === "vault").code, code);
  assert.doesNotMatch(JSON.stringify(report), /person@|token-private|Private/);
});

test("server health uses configured Bitwarden URL, classifies TLS and never copies its contents", async () => {
  let url;
  const f = fixture({ kvGet: () => ({ value: { serverUrl: "https://user:password@example.test" } }),
    healthCheck: async value => { url = value; return { ok: false, error: "CERT_HAS_EXPIRED " + secret }; } });
  const report = await f.doctor.run();
  assert.equal(url, "https://user:password@example.test");
  assert.equal(report.checks.find(c => c.id === "vault").code, "VAULT_SERVER_TLS_REJECTED");
  assert.doesNotMatch(JSON.stringify(report), /password@|person@|token-private|Private/);
});

for (const configured of [true, false]) test(`demo mode, connector configured ${configured}`, async () => {
  const f = fixture({ getConnectorStatus: () => ({ bw: { configured } }) });
  f.options.vault.VAULT_MODE = "demo";
  f.options.vault.readDoctorStatus = () => { throw Error("must not run"); };
  const check = (await f.doctor.run()).checks.find(c => c.id === "vault");
  assert.equal(check.status, configured ? "warn" : "off");
  assert.equal(check.attention, configured);
});

test("missing programs: configured requirements error; optional programs warn without attention", async () => {
  const f = fixture({ getConnectorStatus: () => ({ github: { configured: true, status: "ok" } }),
    spawn: () => { throw Error(secret); } });
  f.options.fs.existsSync = () => false;
  const report = await f.doctor.run();
  for (const id of ["bw", "git"]) assert.equal(report.checks.find(c => c.id === id).status, "error");
  for (const id of ["code", "python"]) {
    const c = report.checks.find(c => c.id === id);
    assert.equal(c.status, "warn"); assert.equal(c.attention, false);
  }
  assert.equal(report.checks.find(c => c.id === "vault").code, "BW_CLI_NOT_INSTALLED");
});

test("optional missing programs and locked vault alone never raise the report dot", async () => {
  const f = fixture({ spawn: () => { throw Error(secret); } });
  f.options.vault.readDoctorStatus = async () => '{"status":"locked"}';
  const report = await f.doctor.run();
  assert.ok(report.summary.warn > 0);
  assert.equal(report.attention, false);
});

test("timeouts kill version-check children and concurrent runs join one promise", async () => {
  const children = [];
  const f = fixture({ timeoutMs: 5, spawn: () => {
    const child = new EventEmitter(); child.stdout = new EventEmitter(); child.stderr = new EventEmitter();
    child.kill = () => { child.killed = true; };
    children.push(child); return child;
  } });
  const a = f.doctor.run(); const b = f.doctor.run();
  assert.equal(a, b); assert.equal(f.doctor.getReport().running, true);
  const report = await a;
  assert.equal(children.length, 3); assert.ok(children.every(c => c.killed));
  assert.equal(report.checks.find(c => c.id === "git").code, "program_timeout");
  assert.equal(f.doctor.getReport().running, false);
});

test("connectors use stored results only; untested, failed and off are distinct", async () => {
  const f = fixture({ getConnectorStatus: () => ({
    github: { configured: true, status: "ok" }, gitlab: { configured: true, status: "error", lastError: secret },
    [secret]: { configured: true }, unused: { configured: false, status: "error" },
  }) });
  const report = await f.doctor.run();
  assert.deepEqual(report.checks.filter(c => c.id.startsWith("connector-")).map(c => c.status), ["ok", "error", "warn", "off"]);
  assert.doesNotMatch(JSON.stringify(report), /person@|token-private|Private/);
});

test("lock comparison detects version changes, required missing and stale extra packages; ignores skipped optional/platform packages", async () => {
  const f = fixture();
  const wanted = f.files["package-lock.json"].packages;
  wanted["node_modules/optional"] = { version: "1.0.0", optional: true };
  wanted["node_modules/other-os"] = { version: "1.0.0", os: ["unsupported"] };
  assert.equal((await f.doctor.run()).checks.find(c => c.id === "packages").status, "ok");
  wanted["node_modules/example"].version = "2.0.0";
  wanted["node_modules/required"] = { version: "1.0.0" };
  f.files["node_modules/.package-lock.json"].packages["node_modules/extra"] = { version: "1.0.0" };
  const check = (await f.doctor.run()).checks.find(c => c.id === "packages");
  assert.equal(check.params.count, 3);
  assert.equal(check.command, "npm --prefix server ci --ignore-scripts");
});

test("approval setup, unreadable locks, unsupported Node and failure sanitization", async () => {
  const f = fixture({ nodeVersion: "23.0.0", humanApproval: { isConfigured: () => false } });
  delete f.files["node_modules/.package-lock.json"];
  const report = await f.doctor.run();
  assert.equal(report.checks.find(c => c.id === "approval").command, "node server/set-approval-password.js");
  assert.equal(report.checks.find(c => c.id === "node").code, "node_unsupported");
  assert.equal(report.checks.find(c => c.id === "packages").code, "packages_unreadable");
  const failing = fixture({ getConnectorStatus: () => { throw Error(secret); } });
  assert.equal((await failing.doctor.run()).checks[0].code, "check_failed");
  assert.doesNotMatch(JSON.stringify(failing.doctor.getReport()), /person@|token-private|Private/);
});

test("scheduling is explicit, unref'ed, idempotent and stopped cleanly", () => {
  const timers = [], cleared = [];
  const timer = (fn, ms) => { const t = { fn, ms, unref() { this.unreferenced = true; } }; timers.push(t); return t; };
  const f = fixture({ setTimeout: timer, setInterval: timer, clearTimeout: t => cleared.push(t), clearInterval: t => cleared.push(t) });
  assert.equal(timers.length, 0);
  f.doctor.start(); f.doctor.start();
  assert.deepEqual(timers.map(t => t.ms), [3000, 900000]);
  assert.ok(timers.every(t => t.unreferenced));
  f.doctor.stop(); assert.deepEqual(cleared, timers);
});


test("Node engine caret union respects minimum and excluded major versions", () => {
  const { satisfiesNodeEngines } = require("./doctor");
  const range = "^22.12.0 || ^24.0.0";
  for (const [version, allowed] of [["22.11.9", false], ["22.12.0", true], ["22.20.0", true], ["23.0.0", false], ["24.0.0", true], ["25.0.0", false]]) {
    assert.equal(satisfiesNodeEngines(version, range), allowed, version);
  }
});

test("configured Python runtime is required; global Bitwarden version also takes the shared CLI lock", async () => {
  const f = fixture({ spawn: () => { throw Error("ENOENT"); } });
  f.options.config.networkTools.servicePython = "configured-python";
  f.options.fs.existsSync = () => false;
  let locked = 0;
  f.options.vault.withBwLock = task => { locked++; return task(); };
  const report = await f.doctor.run();
  assert.equal(locked, 1);
  assert.equal(report.checks.find(c => c.id === "python").status, "error");
});

// ── La comprobación de versión dentro del Doctor ─────────────────────────────
// La lógica de comparación se prueba en version-check.test.js. Esto cubre solo
// el acoplamiento: que el estado llegue bien al informe y, sobre todo, que
// apagada no encienda el punto de atención.

const versionCheckStub = state => ({ check: async () => state });

test("the version check is absent unless the Doctor is given one", async () => {
  const { doctor } = fixture();
  const report = await doctor.run();
  assert.equal(report.checks.find(c => c.id === "version"), undefined);
});

test("a version check that is off carries no attention", async () => {
  // Quien nunca la encendió no debe ver nunca el punto de aviso por su causa.
  const { doctor } = fixture({ versionCheck: versionCheckStub({ state: "off" }), appVersion: "0.1.0" });
  const report = await doctor.run();
  const check = report.checks.find(c => c.id === "version");
  assert.equal(check.status, "off");
  assert.equal(check.code, "version_off");
  assert.equal(check.attention, false);
  assert.equal(report.attention, false);
});

test("a newer published version warns and names both versions", async () => {
  const { doctor } = fixture({ appVersion: "0.1.0-beta.1",
    versionCheck: versionCheckStub({ state: "outdated", latest: "v0.2.0", current: "0.1.0-beta.1" }) });
  const check = (await doctor.run()).checks.find(c => c.id === "version");
  assert.equal(check.status, "warn");
  assert.equal(check.code, "version_outdated");
  assert.equal(check.params.latest, "v0.2.0");
  assert.equal(check.params.current, "0.1.0-beta.1");
});

test("being up to date is ok and reports the running version", async () => {
  const { doctor } = fixture({ appVersion: "0.2.0",
    versionCheck: versionCheckStub({ state: "current", latest: "v0.2.0", current: "0.2.0" }) });
  const check = (await doctor.run()).checks.find(c => c.id === "version");
  assert.equal(check.status, "ok");
  assert.equal(check.version, "0.2.0");
  assert.equal(check.attention, false);
});

test("a failed update check warns and never turns the Doctor red", async () => {
  // No tener internet no es un fallo de esta instalación.
  const { doctor } = fixture({ appVersion: "0.2.0", versionCheck: versionCheckStub({ state: "unknown", detail: "fetch failed" }) });
  const check = (await doctor.run()).checks.find(c => c.id === "version");
  assert.equal(check.status, "warn");
  assert.equal(check.code, "version_unknown");
});

test("a version check that throws cannot take the whole Doctor down", async () => {
  const { doctor } = fixture({ appVersion: "0.2.0",
    versionCheck: { check: async () => { throw new Error("boom"); } } });
  const report = await doctor.run();
  assert.equal(report.checks.find(c => c.id === "version").status, "warn");
  // El resto del informe sigue entero.
  assert.ok(report.checks.find(c => c.id === "packages"));
  assert.doesNotMatch(JSON.stringify(report), /boom/);
});
