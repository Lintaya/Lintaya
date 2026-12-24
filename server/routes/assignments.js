// Assignments — the person's side (send, answer, pause, cancel) and the agent's
// side (take, report) of core/services/assignment-store.js.
//
// The text of an assignment, and of an answer, becomes something an agent acts
// on. So everything that puts text or work in front of an agent asks for the
// approval password: a missing X-Actor header is not proof of a human. Pausing,
// cancelling and removing only take work away, so they just refuse agents.
const { AppError } = require("../core/errors");

function registerAssignmentRoutes({ app, requireAuth, assignmentStore, humanApproval, auditActivity, activeClients = () => [], sendAppError }) {
  for (const [name, dep] of Object.entries({ app, requireAuth, assignmentStore, humanApproval, auditActivity, sendAppError })) {
    if (!dep) throw new TypeError(`registerAssignmentRoutes requires ${name}`);
  }
  const human = humanApproval.requireHuman({ sendAppError });
  const notAgent = (req, res, next) => (req.get("X-Actor") ? sendAppError(res, AppError.forbidden("assignment-requires-human"), req) : next());
  const onlyAgent = (req, res, next) => (req.get("X-Actor") ? next() : sendAppError(res, AppError.badRequest("x-actor-required"), req));
  const audit = action => auditActivity({ provider: "assignments", action });
  const agentOf = req => `agent:${String(req.get("X-Actor")).trim().slice(0, 64)}`;
  const answerWith = handler => (req, res) => {
    try { handler(req, res); } catch (err) { sendAppError(res, err, req); }
  };

  app.get("/api/assignments", requireAuth, answerWith((req, res) => {
    const agents = [...new Set([...activeClients(), ...assignmentStore.clients()].filter(Boolean))].sort();
    res.json({ paused: assignmentStore.isPaused(), agents, assignments: assignmentStore.list() });
  }));
  app.get("/api/assignments/summary", requireAuth, answerWith((req, res) => { res.json(assignmentStore.summary()); }));
  app.get("/api/assignments/:id", requireAuth, answerWith((req, res) => { res.json(assignmentStore.get(req.params.id)); }));

  // ── The person ──
  app.post("/api/assignments", requireAuth, human, audit("Enviar encargo"), answerWith((req, res) => {
    const { instructions, target, expiresInHours } = req.body || {};
    res.status(201).json({ ok: true, assignment: assignmentStore.create({ instructions, target, expiresInHours }, "human:local") });
  }));
  app.post("/api/assignments/pause", requireAuth, notAgent, audit("Pausar encargos"), answerWith((req, res) => {
    res.json({ ok: true, paused: assignmentStore.setPaused(true) });
  }));
  app.post("/api/assignments/resume", requireAuth, human, audit("Reanudar encargos"), answerWith((req, res) => {
    res.json({ ok: true, paused: assignmentStore.setPaused(false) });
  }));

  // ── The agent ──
  app.post("/api/assignments/take", requireAuth, onlyAgent, answerWith((req, res) => {
    res.json(assignmentStore.take(req.body || {}, agentOf(req)));
  }));
  app.post("/api/assignments/:id/report", requireAuth, onlyAgent, answerWith((req, res) => {
    res.json({ ok: true, assignment: assignmentStore.report(req.params.id, req.body || {}, agentOf(req)) });
  }));

  // ── The person, on one assignment ──
  app.post("/api/assignments/:id/answer", requireAuth, human, audit("Responder encargo"), answerWith((req, res) => {
    res.json({ ok: true, assignment: assignmentStore.answer(req.params.id, req.body?.text, "human:local") });
  }));
  app.post("/api/assignments/:id/requeue", requireAuth, human, audit("Devolver encargo a la lista"), answerWith((req, res) => {
    res.json({ ok: true, assignment: assignmentStore.requeue(req.params.id, "human:local") });
  }));
  app.post("/api/assignments/:id/cancel", requireAuth, notAgent, audit("Cancelar encargo"), answerWith((req, res) => {
    res.json({ ok: true, assignment: assignmentStore.cancel(req.params.id, "human:local") });
  }));
  app.delete("/api/assignments/:id", requireAuth, notAgent, audit("Quitar encargo"), answerWith((req, res) => {
    assignmentStore.remove(req.params.id);
    res.json({ ok: true });
  }));
}

module.exports = { registerAssignmentRoutes };
