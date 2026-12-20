const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const Database = require("better-sqlite3");
const { createApp, requireAuth } = require("../app");
const { MAIN_MIGRATIONS, migrate } = require("../core/database");
const { sendAppError } = require("../core/errors");
const { createApprovalStore } = require("../core/services/approval-store");
const { createHumanApproval, writeApprovalPassword } = require("../core/services/human-approval");
const assistantTools = require("../core/assistant-tools");
const { registerApprovalRoutes } = require("./approvals");
const { registerAssistantToolRoutes } = require("./assistant-tools");
const { request } = require("./test-http-harness");

const approvalDir = fs.mkdtempSync(path.join(os.tmpdir(), "lintaya-assistant-routes-"));
const approvalFile = path.join(approvalDir, "approval.json");
const approvalPassword = "correct approval password";
writeApprovalPassword(approvalFile, approvalPassword);
const humanApproval = createHumanApproval({ file: approvalFile });
test.after(() => fs.rmSync(approvalDir, { recursive: true, force: true }));

function setup() {
  const db = new Database(":memory:");
  migrate(db, MAIN_MIGRATIONS);
  const approvalStore = createApprovalStore({ db });
  const kv = new Map();
  const kvGet = (key) => kv.has(key) ? { value: kv.get(key) } : null;
  const kvSet = (key, value) => kv.set(key, value);
  const kvGetByPrefix = (prefix) => Object.fromEntries([...kv].filter(([k]) => k.startsWith(prefix)));
  const app = createApp({ token: "test-token" });
  const executeAction = async () => { throw new Error("connector executor must not run for Builder tools"); };
  registerApprovalRoutes({ app, requireAuth, approvalStore, executeAction, runWriteTool: assistantTools.runWriteTool, kvGet, kvSet, humanApproval, sendAppError });
  registerAssistantToolRoutes({ app, requireAuth, approvalStore, assistantTools, kvGet, kvGetByPrefix, sendAppError });
  return { app, db, kv, headers: { authorization: "Bearer test-token" }, humanApproval };
}

test("lists every Builder tool with its kind and schema", async () => {
  const env = setup();
  const res = await request(env.app, "GET", "/api/assistant/tools", { headers: env.headers });
  assert.equal(res.status, 200);
  const byName = new Map(res.json().map(t => [t.name, t]));
  assert.equal(byName.get("list_boards").kind, "read");
  assert.equal(byName.get("create_board").kind, "write");
  assert.deepEqual(byName.get("create_board").inputSchema.required, ["title"]);
  env.db.close();
});

test("read tools run immediately", async () => {
  const env = setup();
  env.kv.set("module-pages", [{ id: "ops", title: "Ops", tree: { type: "leaf", blocks: ["a", "b"] } }]);
  const res = await request(env.app, "POST", "/api/assistant/tools/list_boards", { headers: { ...env.headers, "x-actor": "mcp" }, body: {} });
  assert.equal(res.status, 200);
  assert.deepEqual(res.json().result.map(b => b.id), ["ops"]);
  env.db.close();
});

test("an agent's write tool waits for a human and runs only after approval", async () => {
  const env = setup();
  const proposed = await request(env.app, "POST", "/api/assistant/tools/create_board", {
    headers: { ...env.headers, "x-actor": "mcp" },
    body: { title: "Operations", blockIds: ["cloudflare.web-analytics"] },
  });
  assert.equal(proposed.status, 202);
  const approval = proposed.json().approval;
  assert.equal(approval.status, "pending");
  assert.equal(approval.requester, "agent:mcp");
  assert.equal(approval.connectorTypeId, "assistant");
  assert.equal(env.kv.get("module-pages"), undefined, "nothing is created before approval");

  const byAgent = await request(env.app, "POST", `/api/approvals/${approval.id}/approve`, { headers: { ...env.headers, "x-actor": "mcp" }, body: {} });
  assert.equal(byAgent.status, 403, "the agent cannot approve its own proposal");

  const session = await env.humanApproval.unlock(approvalPassword);
  const approved = await request(env.app, "POST", `/api/approvals/${approval.id}/approve`, { headers: { ...env.headers, "x-lintaya-approval": session.token }, body: {} });
  assert.equal(approved.status, 200);
  assert.equal(approved.json().approval.status, "succeeded");
  const boards = env.kv.get("module-pages");
  assert.equal(boards.length, 1);
  assert.equal(boards[0].title, "Operations");
  env.db.close();
});

test("rejects unknown tools and proposals missing required fields", async () => {
  const env = setup();
  const unknown = await request(env.app, "POST", "/api/assistant/tools/drop_everything", { headers: env.headers, body: {} });
  assert.equal(unknown.status, 404);
  const missing = await request(env.app, "POST", "/api/assistant/tools/create_board", { headers: env.headers, body: { blockIds: [] } });
  assert.equal(missing.status, 400);
  const wrongType = await request(env.app, "POST", "/api/assistant/tools/create_board", { headers: env.headers, body: { title: "x", blockIds: "a" } });
  assert.equal(wrongType.status, 400);
  const queue = await request(env.app, "GET", "/api/approvals", { headers: env.headers });
  assert.equal(queue.json().length, 0);
  env.db.close();
});
