// Agent activity — the live "what is the agent doing" feed.
//
// An external agent (the MCP server today; the CLI could report the same way)
// posts one step per tool call: first "running", then "done", "error" or
// "approval" when it finishes. The UI polls GET /api/agent-activity and shows
// the steps beside the agent's own transcript, so the person sees the work on
// both sides at once.
//
// The feed is deliberately small and in memory: it is a live view, not an audit
// log (writes are already audited in Logs and in the Approval Center). Steps
// carry only a title and a short summary chosen by the agent adapter, never the
// tool's input or output, so nothing sensitive is kept here.
const { AppError } = require("../core/errors");

const MAX_STEPS = 200;
const RETURNED_STEPS = 60;
const PHASES = new Set(["running", "done", "error", "approval"]);

const text = (value, max) => {
  if (value === undefined || value === null) return "";
  return String(value).replace(/\s+/g, " ").trim().slice(0, max);
};

function cleanVars(vars) {
  if (!vars || typeof vars !== "object" || Array.isArray(vars)) return {};
  const out = {};
  for (const [key, value] of Object.entries(vars).slice(0, 8)) {
    if (!/^[A-Za-z][A-Za-z0-9_]{0,31}$/.test(key)) continue;
    if (typeof value === "number" && Number.isFinite(value)) out[key] = value;
    else if (typeof value === "string") out[key] = text(value, 160);
  }
  return out;
}

function createAgentActivityFeed({ now = () => Date.now() } = {}) {
  let seq = 0;
  const steps = new Map(); // id -> step, in insertion order

  function record(input, actor) {
    const id = text(input?.id, 64);
    if (!/^[A-Za-z0-9_-]{8,64}$/.test(id)) throw AppError.badRequest("invalid-step-id");
    const phase = text(input?.phase, 16);
    if (!PHASES.has(phase)) throw AppError.badRequest("invalid-phase");

    const existing = steps.get(id);
    if (existing && existing.actor !== actor) throw AppError.forbidden("step-belongs-to-another-actor");
    seq += 1;
    const summary = input?.summary && typeof input.summary === "object" ? input.summary : {};
    const step = {
      ...(existing || {}),
      id,
      actor,
      session: text(input?.session, 64) || existing?.session || "",
      client: text(input?.client, 64) || existing?.client || "",
      tool: text(input?.tool, 96) || existing?.tool || "",
      title: text(input?.title, 120) || existing?.title || "",
      phase,
      summary: phase === "running" ? null : {
        key: text(summary.key, 32) || "done",
        text: text(summary.text, 240),
        vars: cleanVars(summary.vars),
      },
      approvalId: text(input?.approvalId, 64) || existing?.approvalId || null,
      startedAt: existing?.startedAt || now(),
      updatedAt: now(),
      seq,
    };
    // Re-insert so the Map stays ordered by last update.
    steps.delete(id);
    steps.set(id, step);
    while (steps.size > MAX_STEPS) steps.delete(steps.keys().next().value);
    return step;
  }

  function list() {
    return [...steps.values()].sort((a, b) => a.startedAt - b.startedAt || a.seq - b.seq).slice(-RETURNED_STEPS);
  }

  return { record, list, get seq() { return seq; } };
}

function registerAgentActivityRoutes({ app, requireAuth, approvalStore, sendAppError, feed = createAgentActivityFeed() }) {
  for (const [name, dep] of Object.entries({ app, requireAuth, sendAppError })) {
    if (!dep) throw new TypeError(`registerAgentActivityRoutes requires ${name}`);
  }

  app.post("/api/agent-activity", requireAuth, (req, res) => {
    try {
      const actor = text(req.get("X-Actor"), 64);
      // Only agents report steps; the person's own clicks are not "agent activity".
      if (!actor) throw AppError.badRequest("x-actor-required");
      const step = feed.record(req.body || {}, `agent:${actor}`);
      res.status(201).json({ ok: true, seq: step.seq });
    } catch (err) { sendAppError(res, err, req); }
  });

  app.get("/api/agent-activity", requireAuth, (req, res) => {
    try {
      const steps = feed.list().map(step => {
        if (!step.approvalId || !approvalStore) return step;
        // The approval's live state, so the feed shows "approved → created"
        // without the agent having to report it.
        const approval = approvalStore.get(step.approvalId);
        return { ...step, approval: approval ? { status: approval.status, failureReason: approval.failureReason || null } : null };
      });
      res.json({ seq: feed.seq, steps });
    } catch (err) { sendAppError(res, err, req); }
  });

  return feed;
}

module.exports = { createAgentActivityFeed, registerAgentActivityRoutes };
