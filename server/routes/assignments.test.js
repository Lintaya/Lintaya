const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const Database = require("better-sqlite3");
const { createApp, requireAuth } = require("../app");
const { MAIN_MIGRATIONS, createKvStore, migrate } = require("../core/database");
const { sendAppError } = require("../core/errors");
const { createAssignmentStore } = require("../core/services/assignment-store");
const { auditConnectorWrite } = require("../core/services/connector-audit");
const { createHumanApproval, writeApprovalPassword } = require("../core/services/human-approval");
const { registerAssignmentRoutes } = require("./assignments");
const { request } = require("./test-http-harness");

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lintaya-assignments-"));
const file = path.join(dir, "approval.json");
writeApprovalPassword(file, "correct approval password");
const humanApproval = createHumanApproval({ file });
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

async function setup(t) {
  const db = new Database(":memory:");
  t.after(() => db.close());
  migrate(db, MAIN_MIGRATIONS);
  const kv = createKvStore(db);
  const logs = [];
  const app = createApp({ token: "test-token" });
  registerAssignmentRoutes({
    app, requireAuth, humanApproval, sendAppError, activeClients: () => ["codex", "codex", ""],
    auditActivity: options => auditConnectorWrite((id, status, message, meta) => logs.push({ id, status, message, meta }), options),
    assignmentStore: createAssignmentStore({ db, kvGet: kv.get, kvSet: kv.set }),
  });
  const base = { authorization: "Bearer test-token" };
  const { token } = await humanApproval.unlock("correct approval password");
  const as = headers => async (method, url, body) => {
    const response = await request(app, method, url, { headers, body });
    return { status: response.status, body: response.json() };
  };
  return { app, logs, anyone: as({}), tab: as(base), person: as({ ...base, "x-lintaya-approval": token }), agent: as({ ...base, "x-actor": "mcp" }), forged: as({ ...base, "x-actor": "mcp", "x-lintaya-approval": token }) };
}

test("only a person with the approval password can put work in front of an agent", async t => {
  const { anyone, tab, person, agent, forged } = await setup(t);
  const work = { instructions: "Review issue 131" };
  assert.equal((await anyone("GET", "/api/assignments")).status, 401);
  for (const caller of [tab, agent, forged]) assert.equal((await caller("POST", "/api/assignments", work)).status, 403);
  const sent = await person("POST", "/api/assignments", work);
  assert.equal(sent.status, 201);
  const { id } = sent.body.assignment;
  await agent("POST", "/api/assignments/take", { session: "session-one", client: "codex" });
  await agent("POST", `/api/assignments/${id}/report`, { session: "session-one", kind: "question", text: "Which branch?" });
  for (const caller of [tab, agent, forged]) {
    assert.equal((await caller("POST", `/api/assignments/${id}/answer`, { text: "main" })).status, 403);
    assert.equal((await caller("POST", `/api/assignments/${id}/requeue`)).status, 403);
    assert.equal((await caller("POST", "/api/assignments/resume")).status, 403);
  }
  assert.equal((await person("POST", `/api/assignments/${id}/answer`, { text: "main" })).body.assignment.status, "running");
});

test("agents take and report; they cannot pause, cancel or remove", async t => {
  const { tab, person, agent } = await setup(t);
  const { id } = (await person("POST", "/api/assignments", { instructions: "one" })).body.assignment;
  assert.equal((await tab("POST", "/api/assignments/take", { session: "session-one" })).status, 400, "a person's tab does not take work");
  assert.equal((await agent("POST", "/api/assignments/take", { session: "session-one", client: "codex" })).body.assignment.id, id);
  assert.equal((await agent("POST", "/api/assignments/pause")).status, 403);
  assert.equal((await agent("POST", `/api/assignments/${id}/cancel`)).status, 403);
  assert.equal((await agent("DELETE", `/api/assignments/${id}`)).status, 403);
  // Taking work away needs no password: it is the safe direction.
  assert.equal((await tab("POST", "/api/assignments/pause")).body.paused, true);
  assert.equal((await tab("POST", `/api/assignments/${id}/cancel`)).body.assignment.status, "cancelled");
  const late = await agent("POST", `/api/assignments/${id}/report`, { session: "session-one", kind: "progress", text: "still here" });
  assert.deepEqual([late.status, late.body.code], [409, "ASSIGNMENT_CANCELLED"]);
  assert.equal((await tab("DELETE", `/api/assignments/${id}`)).status, 200);
  assert.equal((await tab("GET", `/api/assignments/${id}`)).status, 404);
});

test("the list names each known agent once, and the log keeps no text", async t => {
  const { tab, person, logs } = await setup(t);
  await person("POST", "/api/assignments", { instructions: "a private detail" });
  const { body } = await tab("GET", "/api/assignments");
  assert.deepEqual([body.paused, body.agents, body.assignments.length], [false, ["codex"], 1]);
  assert.equal((await tab("GET", "/api/assignments/summary")).body.questions, 0);
  assert.equal(logs.length, 1);
  assert.equal(JSON.stringify(logs).includes("a private detail"), false);
});
