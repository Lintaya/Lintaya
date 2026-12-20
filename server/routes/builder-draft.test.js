const assert = require("node:assert/strict");
const test = require("node:test");
const Database = require("better-sqlite3");
const ZoneTree = require("../../app/zone-tree.js");
const { createApp, requireAuth } = require("../app");
const { MAIN_MIGRATIONS, migrate } = require("../core/database");
const { sendAppError } = require("../core/errors");
const { createApprovalStore } = require("../core/services/approval-store");
const { createBuilderDraft } = require("../core/builder-draft");
const tools = require("../core/assistant-tools");
const { registerBuilderDraftRoutes } = require("./builder-draft");
const { request } = require("./test-http-harness");

function setup(seed = {}) {
  const db = new Database(":memory:");
  migrate(db, MAIN_MIGRATIONS);
  const approvalStore = createApprovalStore({ db });
  const kv = new Map(Object.entries(seed));
  const ctx = { kvGet: key => (kv.has(key) ? { value: kv.get(key) } : null), kvSet: (key, value) => kv.set(key, value) };
  const app = createApp({ token: "test-token" });
  const draft = createBuilderDraft({
    checkTitles: titles => tools.assertBundleTitles(ctx, titles),
    checkContent: tools.assertSecureMediaReferences,
    isConnectorBlock: (connectorId, blockId) => connectorId === "github" && blockId === "open-issues",
  });
  registerBuilderDraftRoutes({ app, requireAuth, approvalStore, describeToolCall: tools.describeToolCall, draft, sendAppError });
  const headers = { authorization: "Bearer test-token", "x-actor": "mcp" };
  const call = async (method, path, body) => {
    const res = await request(app, method, `/api/builder/draft${path}`, { headers, body });
    return { status: res.status, body: res.json() };
  };
  const op = body => call("POST", "/ops", body);
  return { app, kv, ctx, approvalStore, call, op };
}

async function build(env) {
  await env.op({ op: "start", title: "Pendientes" });
  await env.op({ op: "board", title: "Repo", layout: "priority" });
  await env.op({ op: "block", board: "board-1", title: "Issues", connectorId: "github", blockId: "open-issues", scope: "me/app", zone: 2 });
  return env.op({ op: "block", board: "board-1", title: "Notas", content: "# Hola" });
}

test("draft routes need the token", async () => {
  const env = setup();
  for (const [method, path] of [["GET", ""], ["POST", "/ops"], ["POST", "/propose"], ["DELETE", ""]]) {
    assert.equal((await request(env.app, method, `/api/builder/draft${path}`, {})).status, 401, method + path);
  }
});

test("building a draft records each step and saves nothing", async () => {
  const env = setup();
  const { status, body } = await build(env);
  assert.equal(status, 200);
  assert.deepEqual(body.draft.steps.map(step => step.op), ["start", "board-add", "block-add", "block-add"]);
  // Zone 2 was taken on purpose, so the next Block lands in the first empty one.
  assert.deepEqual(body.draft.boards[0].blocks.map(block => [block.title, block.zone]), [["Issues", 2], ["Notas", 1]]);
  assert.equal(env.kv.size, 0);
  assert.equal(env.approvalStore.list().length, 0);
});

test("the draft names the agent of its latest step", async () => {
  const env = setup();
  await env.op({ op: "start", title: "Pendientes", client: "claude-code" });
  const { body } = await env.op({ op: "board", title: "Repo", client: "codex-mcp-client" });
  assert.equal(body.draft.client, "codex-mcp-client");
  assert.equal((await env.op({ op: "dashboard", title: "Otro" })).body.draft.client, "codex-mcp-client", "a step without a name keeps the last one");
});

test("blocks can be changed, moved and removed", async () => {
  const env = setup();
  await build(env);
  await env.op({ op: "board", title: "Otro" });
  let { body } = await env.op({ op: "block", block: "block-2", limit: 5 });
  assert.deepEqual([body.draft.boards[0].blocks[0].limit, body.draft.boards[0].blocks[0].scope], [5, "me/app"]);
  ({ body } = await env.op({ op: "block", block: "block-3", board: "board-4" }));
  assert.deepEqual(body.draft.boards.map(board => board.blocks.map(block => block.id)), [["block-2"], ["block-3"]]);
  ({ body } = await env.op({ op: "block", block: "block-3", connectorId: "github", blockId: "open-issues" }));
  assert.equal(body.draft.boards[1].blocks[0].content, undefined);
  ({ body } = await env.op({ op: "board", board: "board-1", layout: "single" }));
  assert.equal(body.draft.boards[0].blocks[0].zone, 1);
  ({ body } = await env.op({ op: "remove", board: "board-4" }));
  assert.equal(body.draft.boards.length, 1);
});

test("a rejected step leaves the draft as it was", async () => {
  const env = setup({ "custom-blocks": [{ id: "custom-1", title: "Ya existe" }] });
  const before = (await build(env)).body.draft;
  const bad = [
    { op: "block", board: "board-1", title: "Ya existe", content: "x" },
    { op: "block", board: "board-1", title: "notas", content: "x" },
    { op: "block", board: "board-1", title: "A", connectorId: "../vault", blockId: "open-issues" },
    { op: "block", board: "board-1", title: "A", connectorId: "github", blockId: "open-issues", content: "x" },
    { op: "block", board: "board-1", title: "A", content: "![x](http://insecure.example/a.png)" },
    { op: "block", board: "board-1", title: "A", content: "x", zone: 4 },
    { op: "board", title: "B", layout: "spiral" },
    { op: "remove" },
    { op: "toString" },
  ];
  for (const body of bad) assert.equal((await env.op(body)).status, 400, JSON.stringify(body));
  assert.equal((await env.op({ op: "block", board: "board-9", title: "A", content: "x" })).status, 404);
  assert.equal((await env.op({ op: "start", title: "Otro" })).status, 409);
  assert.deepEqual((await env.call("GET", "")).body.draft, before);
  assert.equal((await env.op({ op: "start", title: "Otro", replace: true })).body.draft.boards.length, 0);
});

test("proposing only files an approval, and locks the draft until it is answered", async () => {
  const env = setup();
  await env.op({ op: "start", title: "Pendientes" });
  assert.equal((await env.call("POST", "/propose", { seq: 1 })).status, 400);
  await env.op({ op: "board", title: "Repo" });
  const built = (await env.op({ op: "block", board: "board-1", title: "N", content: "x" })).body.draft;
  assert.equal((await env.call("POST", "/propose", { seq: built.seq - 1 })).status, 409, "an older version than the one on screen");

  const proposed = await env.call("POST", "/propose", { seq: built.seq });
  assert.equal(proposed.status, 202);
  assert.equal(env.kv.size, 0, "nothing is created before the approval");
  assert.equal((await env.op({ op: "dashboard", title: "Cambiado" })).status, 409);
  assert.equal((await env.call("DELETE", "")).status, 409);

  env.approvalStore.resolve(proposed.body.approval.id, "reject", "human:local");
  assert.equal((await env.op({ op: "dashboard", title: "Cambiado" })).status, 200);
  assert.equal((await env.call("DELETE", "")).status, 200);
  assert.equal((await env.call("GET", "")).body.draft, null);
});

test("the approved draft becomes a Dashboard with the same zones and live Blocks", async () => {
  const env = setup();
  const { seq } = (await build(env)).body.draft;
  const { approval } = (await env.call("POST", "/propose", { seq })).body;
  const created = tools.runWriteTool(approval.actionId, approval.input, env.ctx);
  assert.equal(created.dashboard.title, "Pendientes");
  const live = created.blocks.find(block => block.title === "Issues");
  assert.deepEqual([live.kind, live.connectorId, live.blockId, live.scope, live.limit], ["connector", "github", "open-issues", "me/app", 10]);
  const { zones } = ZoneTree.flatten(created.boards[0].tree);
  const titleOf = id => created.blocks.find(block => block.id === id).title;
  assert.deepEqual(zones.map(zone => zone.blocks.map(titleOf)), [["Notas"], ["Issues"], []]);

  env.approvalStore.resolve(approval.id, "approve", "human:local");
  env.approvalStore.consume(approval.id, { connectionId: "assistant", connectorTypeId: "assistant", actionId: approval.actionId, input: approval.input });
  env.approvalStore.finish(approval.id, true);
  assert.equal((await env.call("GET", "")).body.draft.approval, "succeeded");
  assert.equal((await env.op({ op: "board", title: "Tarde" })).status, 409);
  assert.equal((await env.op({ op: "start", title: "Siguiente" })).status, 200, "a created draft needs no replace");
});
