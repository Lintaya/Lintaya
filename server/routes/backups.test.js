const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createApp, requireAuth } = require("../app");
const { AppError, sendAppError } = require("../core/errors");
const { registerBackupRoutes } = require("./backups");
const { createHumanApproval, writeApprovalPassword } = require("../core/services/human-approval");
const { request } = require("./test-http-harness");

const approvalDir = fs.mkdtempSync(path.join(os.tmpdir(), "lintaya-backup-routes-"));
const approvalFile = path.join(approvalDir, "approval.json");
const approvalPassword = "correct approval password";
writeApprovalPassword(approvalFile, approvalPassword);
const humanApproval = createHumanApproval({ file: approvalFile });
test.after(() => fs.rmSync(approvalDir, { recursive: true, force: true }));

function setup(service = {}, approval = humanApproval) {
  const calls = [];
  const app = createApp({ token: "test-token" });
  registerBackupRoutes({
    app, requireAuth, humanApproval: approval, AppError, sendAppError,
    auditActivity: () => (req, res, next) => next(),
    vault: { async lockVaultSession() { calls.push("lock"); } },
    backupService: {
      async exportArchive(password) { calls.push(["export", password]); return Buffer.from('{"encrypted":true}'); },
      async restoreArchive(archive, password) { calls.push(["restore", archive.toString(), password]); return { createdAt: "2026-08-21T00:00:00.000Z", recoveryPoint: "recovery.lhq" }; },
      ...service,
    },
  });
  return { app, calls, headers: { authorization: "Bearer test-token" }, humanApproval };
}

test("export returns an encrypted attachment and never places its password in the response", async () => {
  const env = setup();
  const session = await env.humanApproval.unlock(approvalPassword);
  const res = await request(env.app, "POST", "/api/backups/export", { headers: { ...env.headers, "x-lintaya-approval": session.token }, body: { password: "a strong password" } });
  assert.equal(res.status, 200);
  assert.equal(res.headers["content-type"], "application/vnd.lintaya.backup+json");
  assert.match(res.headers["content-disposition"], /attachment/);
  assert.equal(res.text, '{"encrypted":true}');
  assert.deepEqual(env.calls, [["export", "a strong password"]]);
});

test("import requires explicit confirmation", async () => {
  const { app, calls, headers } = setup();
  const session = await humanApproval.unlock(approvalPassword);
  const res = await request(app, "POST", "/api/backups/import", { headers: { ...headers, "x-lintaya-approval": session.token }, body: Buffer.from("archive") });
  assert.equal(res.status, 400);
  assert.equal(res.json().code, "BAD_REQUEST");
  assert.deepEqual(calls, []);
});

test("the API token alone can neither export nor restore a backup", async () => {
  const { token } = await humanApproval.unlock(approvalPassword);
  const unconfigured = createHumanApproval({ file: path.join(approvalDir, "missing.json") });
  const cases = [
    ["no session", {}, 403, "APPROVAL_SESSION_REQUIRED"],
    ["made-up session", { "x-lintaya-approval": "0".repeat(64) }, 403, "APPROVAL_SESSION_REQUIRED"],
    ["agent with a session", { "x-lintaya-approval": token, "x-actor": "codex" }, 403, "FORBIDDEN"],
    ["no password configured", { "x-lintaya-approval": token }, 503, "APPROVAL_PASSWORD_NOT_CONFIGURED", unconfigured],
  ];
  for (const [label, extra, status, code, approval] of cases) {
    const { app, calls, headers } = setup({}, approval);
    const exported = await request(app, "POST", "/api/backups/export", { headers: { ...headers, ...extra }, body: { password: "a strong password" } });
    const restored = await request(app, "POST", "/api/backups/import", {
      headers: { ...headers, ...extra, "x-lintaya-backup-confirm": "RESTORE", "x-lintaya-backup-password": "a strong password" }, body: Buffer.from("archive"),
    });
    for (const res of [exported, restored]) {
      assert.equal(res.status, status, label);
      assert.equal(res.json().code, code, label);
    }
    assert.deepEqual(calls, [], label);
  }
});

test("import restores archive, locks Vault, and declares restart required", async () => {
  const env = setup();
  const { app, calls, headers } = env;
  const session = await env.humanApproval.unlock(approvalPassword);
  const res = await request(app, "POST", "/api/backups/import", {
    headers: { ...headers, "x-lintaya-approval": session.token, "x-lintaya-backup-confirm": "RESTORE", "x-lintaya-backup-password": "a strong password" },
    body: Buffer.from("archive"),
  });
  assert.equal(res.status, 200);
  assert.deepEqual(res.json(), { ok: true, createdAt: "2026-08-21T00:00:00.000Z", recoveryPoint: "recovery.lhq", vaultLocked: true, restartRequired: true });
  assert.deepEqual(calls, [["restore", "archive", "a strong password"], "lock"]);
});
