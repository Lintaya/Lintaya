// Assignments — work a person writes in Lintaya for an external agent to take
// over MCP. The person sends, one agent takes, reports and finishes; every step
// is an append-only event. Who may do what is decided in routes/assignments.js:
// this file only keeps the rules that hold whoever is calling.
//
// The client name is what the agent says about itself. It routes an assignment
// to the right program; it is not proof of identity.
const { randomUUID } = require("node:crypto");
const { AppError } = require("../errors");

const HOUR = 3600 * 1000;
const EXPIRY_HOURS = [1, 24, 168];
const OPEN = ["running", "question"];
const FINAL = ["done", "failed", "cancelled", "expired"];
const REPORTS = { progress: "running", question: "question", done: "done", failed: "failed" };
const MAX_INSTRUCTIONS = 8000;
const MAX_TEXT = 4000;
const MAX_LINKS = 10;
const MAX_EVENTS = 200;
const LISTED = 50;
const PAUSED_KEY = "assignments-paused";

const fail = (status, code, message, details = null) => new AppError(message, { status, code, details });
const oneLine = (value, max) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);

function body(value, max, what) {
  const text = typeof value === "string" ? value.trim() : "";
  if (!text) throw fail(400, "ASSIGNMENT_TEXT_REQUIRED", `${what} is required.`);
  if (text.length > max) throw fail(400, "ASSIGNMENT_TEXT_TOO_LONG", `${what} is longer than ${max} characters.`, { max });
  return text;
}

// An agent's link is opened by the person, so only plain web addresses pass:
// no javascript:, no file:, and no credentials inside the address.
function cleanLinks(links) {
  if (links === undefined || links === null) return [];
  if (!Array.isArray(links) || links.length > MAX_LINKS) throw fail(400, "ASSIGNMENT_LINKS_INVALID", `links must be a list of up to ${MAX_LINKS} addresses.`);
  return links.map(link => {
    let url = null;
    try { url = new URL(String(link)); } catch { /* refused below */ }
    if (!url || !["http:", "https:"].includes(url.protocol) || url.username || url.password || url.href.length > 2000) {
      throw fail(400, "ASSIGNMENT_LINKS_INVALID", "Each link must be a complete http or https address, without a user or password in it.");
    }
    return url.href;
  });
}

function createAssignmentStore({ db, kvGet, kvSet, now = Date.now, newId = randomUUID }) {
  if (!db || !kvGet || !kvSet) throw new TypeError("createAssignmentStore requires db, kvGet and kvSet");
  const byId = db.prepare("SELECT * FROM assignments WHERE id = ?");
  const eventsOf = db.prepare("SELECT type, actor, text, created_at FROM assignment_events WHERE assignment_id = ? ORDER BY seq ASC");
  const addEvent = db.prepare("INSERT INTO assignment_events (assignment_id, type, actor, text, created_at) VALUES (?, ?, ?, ?, ?)");
  const setStatus = db.prepare("UPDATE assignments SET status = ?, updated_at = ?, finished_at = ? WHERE id = ?");

  const event = (id, type, actor, text = null) => addEvent.run(id, type, actor || null, text, now());

  // Only waiting assignments expire: one that an agent already took is work in
  // progress, and ending it is the person's decision.
  function expireWaiting() {
    const at = now();
    for (const { id } of db.prepare("SELECT id FROM assignments WHERE status = 'pending' AND expires_at <= ?").all(at)) {
      setStatus.run("expired", at, at, id);
      event(id, "expired", null);
    }
  }

  function view(row, { withEvents = false } = {}) {
    if (!row) return null;
    return {
      id: row.id, title: oneLine(row.instructions, 90), instructions: row.instructions, target: row.target, status: row.status,
      createdAt: row.created_at, expiresAt: row.expires_at, updatedAt: row.updated_at, takenAt: row.taken_at, takenBy: row.taken_by, finishedAt: row.finished_at,
      result: row.result, links: JSON.parse(row.links_json),
      ...(withEvents ? { events: eventsOf.all(row.id).map(e => ({ type: e.type, actor: e.actor, text: e.text, createdAt: e.created_at })) } : {}),
    };
  }

  function rowOf(id) {
    expireWaiting();
    const row = byId.get(id);
    if (!row) throw fail(404, "ASSIGNMENT_NOT_FOUND", "There is no such assignment.");
    return row;
  }

  const get = id => view(rowOf(id), { withEvents: true });
  const isPaused = () => kvGet(PAUSED_KEY)?.value === true;
  function setPaused(paused) { kvSet(PAUSED_KEY, paused === true); return isPaused(); }

  function list() {
    expireWaiting();
    // What is still alive first, whatever its age; finished work fills the rest.
    return db.prepare(`SELECT * FROM assignments
      ORDER BY status IN ('pending', 'running', 'question') DESC, updated_at DESC LIMIT ?`).all(LISTED)
      .map(row => view(row, { withEvents: OPEN.includes(row.status) }));
  }

  // What the shell needs for its badge and notices, without any long text.
  function summary() {
    expireWaiting();
    const rows = db.prepare(`SELECT * FROM assignments WHERE status = 'question' OR (status IN ('done', 'failed') AND updated_at > ?)
      ORDER BY updated_at DESC LIMIT 20`).all(now() - HOUR);
    return {
      paused: isPaused(),
      questions: rows.filter(row => row.status === "question").length,
      recent: rows.map(row => ({ id: row.id, title: oneLine(row.instructions, 90), status: row.status, updatedAt: row.updated_at })),
    };
  }

  const clients = () => db.prepare("SELECT DISTINCT taken_by AS client FROM assignments WHERE taken_by IS NOT NULL").all().map(row => row.client);

  const create = db.transaction(({ instructions, target = null, expiresInHours = 24 }, actor) => {
    const text = body(instructions, MAX_INSTRUCTIONS, "The assignment's text");
    if (!EXPIRY_HOURS.includes(expiresInHours)) throw fail(400, "ASSIGNMENT_EXPIRY_INVALID", `expiresInHours must be one of ${EXPIRY_HOURS.join(", ")}.`);
    const id = newId(), at = now();
    db.prepare(`INSERT INTO assignments (id, instructions, target, status, created_at, updated_at, expires_at, expiry_hours)
      VALUES (?, ?, ?, 'pending', ?, ?, ?, ?)`).run(id, text, oneLine(target, 64) || null, at, at, at + expiresInHours * HOUR, expiresInHours);
    event(id, "created", actor);
    return get(id);
  });

  // One open assignment per agent session, and one session per assignment. A
  // session that already holds one gets it back, which is also how it reads the
  // person's answer to a question.
  const take = db.transaction(({ session, client }, actor) => {
    const who = oneLine(session, 64), name = oneLine(client, 64);
    if (!/^[A-Za-z0-9_-]{8,64}$/.test(who)) throw fail(400, "ASSIGNMENT_SESSION_INVALID", "A session id is required.");
    expireWaiting();
    const held = db.prepare("SELECT * FROM assignments WHERE taken_session = ? AND status IN ('running', 'question')").get(who);
    if (held) return { assignment: view(held, { withEvents: true }), held: true, paused: isPaused() };
    if (isPaused()) return { assignment: null, held: false, paused: true };
    const next = db.prepare(`SELECT id FROM assignments WHERE status = 'pending' AND (target IS NULL OR target = ?)
      ORDER BY created_at ASC, rowid ASC LIMIT 1`).get(name);
    if (!next) return { assignment: null, held: false, paused: false };
    const at = now();
    db.prepare(`UPDATE assignments SET status = 'running', taken_session = ?, taken_by = ?, taken_at = ?, updated_at = ?
      WHERE id = ? AND status = 'pending'`).run(who, name || null, at, at, next.id);
    event(next.id, "taken", actor, name || null);
    return { assignment: get(next.id), held: false, paused: false };
  });

  const report = db.transaction((id, { session, kind, text, links }, actor) => {
    if (!Object.hasOwn(REPORTS, kind)) throw fail(400, "ASSIGNMENT_REPORT_INVALID", `kind must be one of ${Object.keys(REPORTS).join(", ")}.`);
    const row = rowOf(id);
    if (row.status === "cancelled") throw fail(409, "ASSIGNMENT_CANCELLED", "The user cancelled this assignment. Stop working on it.");
    if (!OPEN.includes(row.status) || row.taken_session !== oneLine(session, 64)) {
      throw fail(409, "ASSIGNMENT_NOT_YOURS", "This session does not hold that assignment. Take one first.");
    }
    const message = body(text, kind === "done" || kind === "failed" ? MAX_INSTRUCTIONS : MAX_TEXT, "text");
    const status = REPORTS[kind], final = FINAL.includes(status), at = now();
    // A runaway agent cannot grow the ledger forever, but it can always finish.
    if (!final && db.prepare("SELECT COUNT(*) AS n FROM assignment_events WHERE assignment_id = ?").get(id).n >= MAX_EVENTS) {
      throw fail(409, "ASSIGNMENT_TOO_MANY_REPORTS", "This assignment has too many reports. Finish it now.");
    }
    const addresses = final ? cleanLinks(links) : [];
    setStatus.run(status, at, final ? at : null, id);
    if (final) db.prepare("UPDATE assignments SET result = ?, links_json = ? WHERE id = ?").run(message, JSON.stringify(addresses), id);
    event(id, kind, actor, final ? null : message);
    return get(id);
  });

  const answer = db.transaction((id, text, actor) => {
    const row = rowOf(id);
    if (row.status !== "question") throw fail(409, "ASSIGNMENT_WRONG_STATE", "This assignment is not waiting for an answer.", { status: row.status });
    const message = body(text, MAX_TEXT, "The answer");
    setStatus.run("running", now(), null, id);
    event(id, "answer", actor, message);
    return get(id);
  });

  // Back to the waiting list: the agent that had it stopped, or its time ran out.
  const requeue = db.transaction((id, actor) => {
    const row = rowOf(id);
    if (!OPEN.includes(row.status) && !["failed", "expired"].includes(row.status)) {
      throw fail(409, "ASSIGNMENT_WRONG_STATE", "This assignment cannot go back to the waiting list.", { status: row.status });
    }
    const at = now();
    db.prepare(`UPDATE assignments SET status = 'pending', taken_session = NULL, taken_by = NULL, taken_at = NULL, finished_at = NULL,
      result = NULL, links_json = '[]', updated_at = ?, expires_at = ? WHERE id = ?`).run(at, at + row.expiry_hours * HOUR, id);
    event(id, "requeued", actor);
    return get(id);
  });

  const cancel = db.transaction((id, actor) => {
    const row = rowOf(id);
    if (FINAL.includes(row.status)) throw fail(409, "ASSIGNMENT_WRONG_STATE", "This assignment is already over.", { status: row.status });
    const at = now();
    setStatus.run("cancelled", at, at, id);
    event(id, "cancelled", actor);
    return get(id);
  });

  const remove = db.transaction(id => {
    const row = rowOf(id);
    if (!FINAL.includes(row.status)) throw fail(409, "ASSIGNMENT_WRONG_STATE", "Cancel this assignment before removing it.", { status: row.status });
    db.prepare("DELETE FROM assignment_events WHERE assignment_id = ?").run(id);
    db.prepare("DELETE FROM assignments WHERE id = ?").run(id);
  });

  return { create, take, report, answer, requeue, cancel, remove, get, list, summary, clients, isPaused, setPaused };
}

module.exports = { createAssignmentStore, EXPIRY_HOURS, MAX_INSTRUCTIONS, MAX_TEXT };
