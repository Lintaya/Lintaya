// REST for the Builder draft (server/core/builder-draft.js). An agent changes
// the draft with POST /ops; the person watches it in the Live build view and
// decides. Creating it files the usual Approval Center request, built here from
// the draft the server holds, and the view then asks for the approval password.
const { AppError } = require("../core/errors");
const { ASSISTANT_CONNECTOR_TYPE_ID } = require("./approvals");

const BUNDLE_TOOL = "create_dashboard_bundle";
const IN_PROGRESS = new Set(["pending", "approved", "executing"]);

function registerBuilderDraftRoutes({ app, requireAuth, approvalStore, describeToolCall, draft, sendAppError }) {
  for (const [name, dep] of Object.entries({ app, requireAuth, approvalStore, describeToolCall, draft, sendAppError })) {
    if (!dep) throw new TypeError(`registerBuilderDraftRoutes requires ${name}`);
  }

  const approvalOf = work => (work?.approvalId ? approvalStore.get(work.approvalId) : null);
  const view = () => {
    const work = draft.get();
    if (!work) return { draft: null };
    const { nextId, actor, ...rest } = work;
    return { draft: { ...rest, approval: approvalOf(work)?.status || null } };
  };
  // What is being approved must not change under the person's eyes.
  const assertFree = () => {
    if (IN_PROGRESS.has(approvalOf(draft.get())?.status)) {
      throw AppError.conflict("The person is deciding whether to create this draft. Wait for their answer before changing it.");
    }
  };

  app.get("/api/builder/draft", requireAuth, (req, res) => {
    try { res.json(view()); } catch (err) { sendAppError(res, err, req); }
  });

  app.post("/api/builder/draft/ops", requireAuth, (req, res) => {
    try {
      assertFree();
      const body = req.body || {};
      const actor = String(req.get("X-Actor") || "").trim().slice(0, 64);
      // Once created, the draft is history: the next start needs no "replace".
      if (approvalOf(draft.get())?.status === "succeeded") {
        if (body.op !== "start") throw AppError.conflict("This draft was already created. Start a new one.");
        draft.discard();
      }
      draft.run(body, actor ? `agent:${actor}` : "unverified:local");
      res.json(view());
    } catch (err) { sendAppError(res, err, req); }
  });

  // Files the approval; it creates nothing. `seq` is the version the person saw.
  app.post("/api/builder/draft/propose", requireAuth, (req, res) => {
    try {
      assertFree();
      const work = draft.get();
      if (approvalOf(work)?.status === "succeeded") throw AppError.conflict("This draft was already created");
      const input = draft.toBundle();
      if (req.body?.seq !== work.seq) throw AppError.conflict("The draft changed. Look at it again before creating it.");
      const approval = approvalStore.request({
        connectionId: ASSISTANT_CONNECTOR_TYPE_ID, connectorTypeId: ASSISTANT_CONNECTOR_TYPE_ID,
        actionId: BUNDLE_TOOL, actionTitle: describeToolCall(BUNDLE_TOOL, input), input, requester: work.actor,
      });
      draft.setApproval(approval.id);
      res.status(202).json({ status: "approval-required", approval });
    } catch (err) { sendAppError(res, err, req); }
  });

  app.delete("/api/builder/draft", requireAuth, (req, res) => {
    try {
      assertFree();
      draft.discard();
      res.json({ ok: true });
    } catch (err) { sendAppError(res, err, req); }
  });
}

module.exports = { registerBuilderDraftRoutes };
