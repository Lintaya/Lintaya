const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { createApp, requireAuth } = require("../app");
const { sendAppError } = require("../core/errors");
const { createHumanApproval, writeApprovalPassword } = require("../core/services/human-approval");
const { registerHumanApprovalRoutes } = require("./human-approval");
const { request } = require("./test-http-harness");

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lintaya-human-approval-routes-"));
const file = path.join(dir, "approval.json");
const password = "correct approval password";
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

function setup() {
  const humanApproval = createHumanApproval({ file });
  const app = createApp({ token: "test-token" });
  registerHumanApprovalRoutes({ app, requireAuth, humanApproval, sendAppError });
  return { app, humanApproval, headers: { authorization: "Bearer test-token" } };
}

test("reports setup status, refuses agents, and never exposes the password", async () => {
  const env = setup();
  const unconfigured = await request(env.app, "GET", "/api/human-approval", { headers: env.headers });
  assert.equal(unconfigured.status, 200);
  assert.equal(unconfigured.json().configured, false);
  assert.equal(unconfigured.json().command, "node server/set-approval-password.js");
  const agent = await request(env.app, "POST", "/api/human-approval/unlock", { headers: { ...env.headers, "x-actor": "codex" }, body: { password } });
  assert.equal(agent.status, 403);
  assert.equal(agent.json().code, "FORBIDDEN");
  const missing = await request(env.app, "POST", "/api/human-approval/unlock", { headers: env.headers, body: { password } });
  assert.equal(missing.status, 503);
  assert.equal(missing.json().code, "APPROVAL_PASSWORD_NOT_CONFIGURED");
});

test("unlocks with no-store and locks the session", async () => {
  writeApprovalPassword(file, password);
  const env = setup();
  const unlocked = await request(env.app, "POST", "/api/human-approval/unlock", { headers: env.headers, body: { password } });
  assert.equal(unlocked.status, 200);
  assert.equal(unlocked.headers["cache-control"], "no-store");
  const token = unlocked.json().token;
  assert.equal(unlocked.text.includes(password), false);
  const locked = await request(env.app, "POST", "/api/human-approval/lock", { headers: { ...env.headers, "x-lintaya-approval": token } });
  assert.deepEqual(locked.json(), { ok: true });
  assert.equal(env.humanApproval.verify(token), false);
});
