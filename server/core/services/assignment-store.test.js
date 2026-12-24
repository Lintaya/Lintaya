const assert = require("node:assert/strict");
const test = require("node:test");
const Database = require("better-sqlite3");
const { MAIN_MIGRATIONS, createKvStore, migrate } = require("../database");
const { createAssignmentStore } = require("./assignment-store");

const HOUR = 3600 * 1000;
const claude = { session: "session-claude", client: "claude-code" };
const qoder = { session: "session-qoder", client: "qoder" };

function setup(t) {
  const db = new Database(":memory:");
  t.after(() => db.close());
  migrate(db, MAIN_MIGRATIONS);
  let time = 1_000_000;
  const kv = createKvStore(db);
  const store = createAssignmentStore({ db, kvGet: kv.get, kvSet: kv.set, now: () => time });
  return { db, store, advance: ms => { time += ms; }, send: (instructions, extra = {}) => store.create({ instructions, ...extra }, "human:local") };
}
const code = expected => err => { assert.equal(err.code, expected); return true; };

test("an assignment goes from sent to done, and keeps every step", t => {
  const { store, send } = setup(t);
  const { id } = send("Review issue 131\nand propose a fix");
  assert.equal(store.get(id).title, "Review issue 131 and propose a fix");
  assert.equal(store.take(claude, "agent:mcp").assignment.id, id);
  store.report(id, { ...claude, kind: "progress", text: "Reading the issue" }, "agent:mcp");
  assert.equal(store.report(id, { ...claude, kind: "question", text: "Which branch?" }, "agent:mcp").status, "question");
  store.answer(id, "main", "human:local");
  const again = store.take(claude, "agent:mcp");
  assert.deepEqual([again.held, again.assignment.status, again.assignment.events.at(-1).text], [true, "running", "main"]);
  const done = store.report(id, { ...claude, kind: "done", text: "Fixed", links: ["https://example.com/pull/1"] }, "agent:mcp");
  assert.deepEqual([done.status, done.result, done.links], ["done", "Fixed", ["https://example.com/pull/1"]]);
  assert.deepEqual(done.events.map(e => e.type), ["created", "taken", "progress", "question", "answer", "done"]);
  assert.equal(store.take(claude, "agent:mcp").assignment, null, "nothing is left to take");
});

test("two agents never hold the same assignment, and each holds one", t => {
  const { store, send } = setup(t);
  const first = send("one"), second = send("two");
  send("three");
  assert.equal(store.take(claude, "agent:mcp").assignment.id, first.id);
  assert.equal(store.take(qoder, "agent:mcp").assignment.id, second.id);
  assert.equal(store.take(claude, "agent:mcp").assignment.id, first.id, "it gets back the one it holds");
  assert.throws(() => store.report(first.id, { ...qoder, kind: "done", text: "mine" }, "agent:mcp"), code("ASSIGNMENT_NOT_YOURS"));
});

test("an assignment for one agent is not offered to another", t => {
  const { store, send } = setup(t);
  const { id } = send("only for Qoder", { target: "qoder" });
  assert.equal(store.take(claude, "agent:mcp").assignment, null);
  assert.equal(store.take(qoder, "agent:mcp").assignment.id, id);
});

test("pausing hands out nothing new, but lets the work in progress end", t => {
  const { store, send } = setup(t);
  const { id } = send("one");
  send("two");
  store.take(claude, "agent:mcp");
  store.setPaused(true);
  assert.deepEqual(store.take(qoder, "agent:mcp"), { assignment: null, held: false, paused: true });
  assert.equal(store.take(claude, "agent:mcp").assignment.id, id);
  assert.equal(store.report(id, { ...claude, kind: "done", text: "ok" }, "agent:mcp").status, "done");
  store.setPaused(false);
  assert.ok(store.take(qoder, "agent:mcp").assignment);
});

test("a cancelled assignment tells its agent to stop, and only then can be removed", t => {
  const { db, store, send } = setup(t);
  const { id } = send("one");
  store.take(claude, "agent:mcp");
  assert.throws(() => store.remove(id), code("ASSIGNMENT_WRONG_STATE"));
  store.cancel(id, "human:local");
  assert.throws(() => store.report(id, { ...claude, kind: "progress", text: "still here" }, "agent:mcp"), code("ASSIGNMENT_CANCELLED"));
  assert.throws(() => store.cancel(id, "human:local"), code("ASSIGNMENT_WRONG_STATE"));
  store.remove(id);
  assert.throws(() => store.get(id), code("ASSIGNMENT_NOT_FOUND"));
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM assignment_events").get().n, 0);
});

test("a waiting assignment expires; one already taken does not", t => {
  const { store, send, advance } = setup(t);
  const taken = send("taken", { expiresInHours: 1 }), waiting = send("waiting", { expiresInHours: 1 });
  store.take(claude, "agent:mcp");
  advance(2 * HOUR);
  assert.equal(store.take(qoder, "agent:mcp").assignment, null);
  assert.deepEqual([store.get(taken.id).status, store.get(waiting.id).status], ["running", "expired"]);
  const back = store.requeue(waiting.id, "human:local");
  assert.deepEqual([back.status, back.expiresAt - back.updatedAt], ["pending", HOUR], "it waits for as long as it was given");
});

test("putting an assignment back frees it from the agent that had it", t => {
  const { store, send } = setup(t);
  const { id } = send("one");
  store.take(claude, "agent:mcp");
  store.requeue(id, "human:local");
  assert.equal(store.take(qoder, "agent:mcp").assignment.id, id);
  assert.throws(() => store.report(id, { ...claude, kind: "done", text: "late" }, "agent:mcp"), code("ASSIGNMENT_NOT_YOURS"));
  store.report(id, { ...qoder, kind: "done", text: "ok" }, "agent:mcp");
  assert.throws(() => store.requeue(id, "human:local"), code("ASSIGNMENT_WRONG_STATE"));
});

test("text, expiry, kinds and links are checked", t => {
  const { store, send } = setup(t);
  assert.throws(() => send("   "), code("ASSIGNMENT_TEXT_REQUIRED"));
  assert.throws(() => send({ toString: () => "object" }), code("ASSIGNMENT_TEXT_REQUIRED"));
  assert.throws(() => send("x".repeat(8001)), code("ASSIGNMENT_TEXT_TOO_LONG"));
  assert.throws(() => send("one", { expiresInHours: 9999 }), code("ASSIGNMENT_EXPIRY_INVALID"));
  const { id } = send("one");
  assert.throws(() => store.take({ session: "x", client: "a" }, "agent:mcp"), code("ASSIGNMENT_SESSION_INVALID"));
  store.take(claude, "agent:mcp");
  assert.throws(() => store.report(id, { ...claude, kind: "constructor", text: "a" }, "agent:mcp"), code("ASSIGNMENT_REPORT_INVALID"));
  for (const link of ["javascript:alert(1)", "file:///etc/passwd", "https://user:pass@example.com", "not a link"]) {
    assert.throws(() => store.report(id, { ...claude, kind: "done", text: "a", links: [link] }, "agent:mcp"), code("ASSIGNMENT_LINKS_INVALID"), link);
  }
  assert.equal(store.get(id).status, "running", "a refused report changes nothing");
});

test("an agent that reports without end is stopped, and can still finish", t => {
  const { store, send } = setup(t);
  const { id } = send("one");
  store.take(claude, "agent:mcp");
  assert.throws(() => { for (let i = 0; i < 300; i++) store.report(id, { ...claude, kind: "progress", text: `step ${i}` }, "agent:mcp"); }, code("ASSIGNMENT_TOO_MANY_REPORTS"));
  assert.equal(store.report(id, { ...claude, kind: "failed", text: "gave up" }, "agent:mcp").status, "failed");
});

test("the summary counts questions and recent endings without long texts", t => {
  const { store, send, advance } = setup(t);
  const { id } = send("one");
  store.take(claude, "agent:mcp");
  store.report(id, { ...claude, kind: "question", text: "Which branch?" }, "agent:mcp");
  assert.equal(store.summary().questions, 1);
  store.report(id, { ...claude, kind: "done", text: "a long result" }, "agent:mcp");
  const { questions, recent } = store.summary();
  assert.deepEqual([questions, recent.map(r => r.status), JSON.stringify(recent).includes("a long result")], [0, ["done"], false]);
  advance(2 * HOUR);
  assert.deepEqual(store.summary().recent, []);
});
