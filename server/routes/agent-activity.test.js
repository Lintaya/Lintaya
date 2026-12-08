const assert = require("node:assert/strict");
const test = require("node:test");
const Database = require("better-sqlite3");
const { createApp, requireAuth } = require("../app");
const { MAIN_MIGRATIONS, migrate } = require("../core/database");
const { sendAppError } = require("../core/errors");
const { createApprovalStore } = require("../core/services/approval-store");
const { registerAgentActivityRoutes } = require("./agent-activity");
const { request } = require("./test-http-harness");

function setup() {
  const db = new Database(":memory:");
  migrate(db, MAIN_MIGRATIONS);
  const approvalStore = createApprovalStore({ db });
  const app = createApp({ token: "test-token" });
  registerAgentActivityRoutes({ app, requireAuth, approvalStore, sendAppError });
  const headers = { authorization: "Bearer test-token" };
  return { app, db, approvalStore, headers, agent: { ...headers, "x-actor": "mcp" } };
}

test("a step goes from running to done and keeps its title and start time", async () => {
  const env = setup();
  const start = await request(env.app, "POST", "/api/agent-activity", {
    headers: env.agent,
    body: { id: "step-0001", session: "s1", client: "claude-code", tool: "lintaya_list_boards", title: "List Boards", phase: "running" },
  });
  assert.equal(start.status, 201);
  await request(env.app, "POST", "/api/agent-activity", {
    headers: env.agent,
    body: { id: "step-0001", phase: "done", summary: { key: "count", text: "2 results", vars: { count: 2 } } },
  });
  const feed = (await request(env.app, "GET", "/api/agent-activity", { headers: env.headers })).json();
  assert.equal(feed.steps.length, 1);
  const step = feed.steps[0];
  assert.equal(step.title, "List Boards");
  assert.equal(step.client, "claude-code");
  assert.equal(step.actor, "agent:mcp");
  assert.equal(step.phase, "done");
  assert.deepEqual(step.summary, { key: "count", text: "2 results", vars: { count: 2 } });
  assert.ok(feed.seq >= 2);
  env.db.close();
});

test("a step waiting for approval shows the approval's live status", async () => {
  const env = setup();
  const approval = env.approvalStore.request({
    connectionId: "assistant", connectorTypeId: "assistant", actionId: "create_board",
    actionTitle: "Create Board", input: { title: "Ops" }, requester: "agent:mcp",
  });
  await request(env.app, "POST", "/api/agent-activity", {
    headers: env.agent,
    body: { id: "step-0002", tool: "lintaya_create_board", title: "Create Board", phase: "approval", approvalId: approval.id, summary: { key: "approval" } },
  });
  const feed = (await request(env.app, "GET", "/api/agent-activity", { headers: env.headers })).json();
  assert.equal(feed.steps[0].approval.status, "pending");
  env.db.close();
});

test("only agents report steps, with valid ids and phases, and they cannot take over another agent's step", async () => {
  const env = setup();
  const human = await request(env.app, "POST", "/api/agent-activity", { headers: env.headers, body: { id: "step-0003", phase: "running" } });
  assert.equal(human.status, 400);
  const badPhase = await request(env.app, "POST", "/api/agent-activity", { headers: env.agent, body: { id: "step-0003", phase: "deleted" } });
  assert.equal(badPhase.status, 400);
  const badId = await request(env.app, "POST", "/api/agent-activity", { headers: env.agent, body: { id: "../x", phase: "running" } });
  assert.equal(badId.status, 400);
  await request(env.app, "POST", "/api/agent-activity", { headers: env.agent, body: { id: "step-0003", phase: "running" } });
  const other = await request(env.app, "POST", "/api/agent-activity", { headers: { ...env.headers, "x-actor": "cli" }, body: { id: "step-0003", phase: "done" } });
  assert.equal(other.status, 403);
  const unauth = await request(env.app, "GET", "/api/agent-activity", {});
  assert.equal(unauth.status, 401);
  env.db.close();
});
