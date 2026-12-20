const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const Database = require("better-sqlite3");
const { createApp, requireAuth } = require("../app");
const { MAIN_MIGRATIONS, migrate } = require("../core/database");
const { sendAppError } = require("../core/errors");
const { createActionRegistry, publicActionShape } = require("../core/actions/registry");
const { createActionExecutor } = require("../core/actions/execute");
const { createApprovalStore } = require("../core/services/approval-store");
const { createHumanApproval, writeApprovalPassword } = require("../core/services/human-approval");
const { registerActionsRoutes } = require("./actions");
const { registerApprovalRoutes } = require("./approvals");
const { request } = require("./test-http-harness");

const approvalDir = fs.mkdtempSync(path.join(os.tmpdir(), "lintaya-approval-routes-"));
const approvalFile = path.join(approvalDir, "approval.json");
const approvalPassword = "correct approval password";
writeApprovalPassword(approvalFile, approvalPassword);
const humanApproval = createHumanApproval({ file: approvalFile });
test.after(() => fs.rmSync(approvalDir, { recursive: true, force: true }));

function setup(approval = humanApproval) {
  const db = new Database(":memory:");
  migrate(db, MAIN_MIGRATIONS);
  const approvalStore = createApprovalStore({ db });
  const registry = createActionRegistry();
  let calls = 0;
  registry.registerAction({
    id: "delete-document", connectorTypeId: "outline", title: "Delete document", effect: "destructive",
    inputSchema: { type: "object", required: ["id"], additionalProperties: false, properties: { id: { type: "string" } } },
    outputSchema: { type: "object", required: ["deleted"], properties: { deleted: { type: "boolean" } } },
    handler: async () => { calls++; return { deleted: true }; },
  });
  const kv = new Map([["connector-config-outline", { apiKey: "kept-in-secret-store" }]]);
  const executeAction = createActionExecutor({
    registry, kvGet: (key) => kv.has(key) ? { value: kv.get(key) } : null, kvSet: (key, value) => kv.set(key, value),
    connectorLog: () => {}, resolveConnectorType: () => "outline", approvalStore,
  });
  const app = createApp({ token: "test-token" });
  registerActionsRoutes({ app, requireAuth, registry, publicActionShape, executeAction, resolveConnectorType: () => "outline", sendAppError });
  registerApprovalRoutes({ app, requireAuth, approvalStore, executeAction, humanApproval: approval, sendAppError });
  return { app, headers: { authorization: "Bearer test-token" }, calls, getCalls: () => calls, db, humanApproval };
}

test("a destructive action becomes a pending approval and runs only after a human approves it", async () => {
  const env = setup();
  const created = await request(env.app, "POST", "/api/connectors/outline/actions/delete-document", { headers: { ...env.headers, "x-actor": "codex" }, body: { id: "doc-1" } });
  assert.equal(created.status, 202);
  const pending = created.json().approval;
  const session = await env.humanApproval.unlock(approvalPassword);
  assert.equal(pending.status, "pending");
  assert.equal(env.getCalls(), 0);
  const queue = await request(env.app, "GET", "/api/approvals", { headers: env.headers });
  assert.equal(queue.json().length, 1);
  const approved = await request(env.app, "POST", `/api/approvals/${pending.id}/approve`, { headers: { ...env.headers, "x-lintaya-approval": session.token }, body: {} });
  assert.equal(approved.status, 200);
  assert.equal(approved.json().approval.status, "succeeded");
  assert.equal(env.getCalls(), 1);
  env.db.close();
});

const ACTION = "/api/connectors/outline/actions/delete-document";

test("leaving out X-Actor does not let an agent approve its own request", async () => {
  let time = 0;
  const expiring = createHumanApproval({ file: approvalFile, now: () => time, ttlMs: 10 });
  const expired = (await expiring.unlock(approvalPassword)).token;
  time = 11;
  const locked = (await humanApproval.unlock(approvalPassword)).token;
  humanApproval.lock(locked);
  const live = (await humanApproval.unlock(approvalPassword)).token;
  const unconfigured = createHumanApproval({ file: path.join(approvalDir, "missing.json") });
  const cases = [
    ["no session", {}, 403, "APPROVAL_SESSION_REQUIRED"],
    ["made-up session", { "x-lintaya-approval": "0".repeat(64) }, 403, "APPROVAL_SESSION_REQUIRED"],
    ["API token as session", { "x-lintaya-approval": "test-token" }, 403, "APPROVAL_SESSION_REQUIRED"],
    ["expired session", { "x-lintaya-approval": expired }, 403, "APPROVAL_SESSION_REQUIRED", expiring],
    ["locked session", { "x-lintaya-approval": locked }, 403, "APPROVAL_SESSION_REQUIRED"],
    ["agent with a live session", { "x-lintaya-approval": live, "x-actor": "codex" }, 403, "FORBIDDEN"],
    ["no password configured", { "x-lintaya-approval": live }, 503, "APPROVAL_PASSWORD_NOT_CONFIGURED", unconfigured],
  ];
  for (const [label, extra, status, code, approval] of cases) {
    const env = setup(approval);
    const created = await request(env.app, "POST", ACTION, { headers: { ...env.headers, "x-actor": "codex" }, body: { id: "doc-1" } });
    const id = created.json().approval.id;
    const res = await request(env.app, "POST", `/api/approvals/${id}/approve`, { headers: { ...env.headers, ...extra }, body: {} });
    assert.equal(res.status, status, label);
    assert.equal(res.json().code, code, label);
    const after = await request(env.app, "GET", `/api/approvals/${id}`, { headers: env.headers });
    assert.equal(after.json().status, "pending", label);
    assert.equal(env.getCalls(), 0, label);
    env.db.close();
  }
});

test("a request without X-Actor is not recorded as human, and a person can approve it once", async () => {
  const env = setup();
  const created = await request(env.app, "POST", ACTION, { headers: env.headers, body: { id: "doc-1" } });
  const { id, requester } = created.json().approval;
  assert.equal(requester, "unverified:local");
  const { token } = await humanApproval.unlock(approvalPassword);
  const headers = { ...env.headers, "x-lintaya-approval": token };
  const approved = await request(env.app, "POST", `/api/approvals/${id}/approve`, { headers, body: {} });
  assert.equal(approved.status, 200);
  assert.equal(approved.json().approval.resolvedBy, "human:local");
  const again = await request(env.app, "POST", `/api/approvals/${id}/approve`, { headers, body: {} });
  assert.equal(again.status, 409);
  assert.equal(env.getCalls(), 1);
  env.db.close();
});

test("a rejection records whether a person was proven", async () => {
  const env = setup();
  const { token } = await humanApproval.unlock(approvalPassword);
  for (const [extra, expected] of [[{}, "unverified:local"], [{ "x-lintaya-approval": token }, "human:local"]]) {
    const created = await request(env.app, "POST", ACTION, { headers: env.headers, body: { id: "doc-1" } });
    const res = await request(env.app, "POST", `/api/approvals/${created.json().approval.id}/reject`, { headers: { ...env.headers, ...extra }, body: {} });
    assert.equal(res.status, 200);
    assert.equal(res.json().approval.resolvedBy, expected);
  }
  assert.equal(env.getCalls(), 0);
  env.db.close();
});

test("an agent cannot resolve an approval and rejection never calls the provider", async () => {
  const env = setup();
  const created = await request(env.app, "POST", "/api/connectors/outline/actions/delete-document", { headers: { ...env.headers, "x-actor": "codex" }, body: { id: "doc-1" } });
  const id = created.json().approval.id;
  const forbidden = await request(env.app, "POST", `/api/approvals/${id}/approve`, { headers: { ...env.headers, "x-actor": "codex" }, body: {} });
  assert.equal(forbidden.status, 403);
  const rejected = await request(env.app, "POST", `/api/approvals/${id}/reject`, { headers: env.headers, body: {} });
  assert.equal(rejected.status, 200);
  assert.equal(rejected.json().approval.status, "rejected");
  assert.equal(env.getCalls(), 0);
  env.db.close();
});
