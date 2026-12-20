const { AppError } = require("../core/errors");

const COMMAND = "node server/set-approval-password.js";

function registerHumanApprovalRoutes({ app, requireAuth, humanApproval, sendAppError }) {
  for (const [name, dep] of Object.entries({ app, requireAuth, humanApproval, sendAppError })) {
    if (!dep) throw new TypeError(`registerHumanApprovalRoutes requires ${name}`);
  }

  app.get("/api/human-approval", requireAuth, (req, res) => {
    try {
      res.json({ configured: humanApproval.isConfigured(), command: COMMAND });
    } catch (error) { sendAppError(res, error, req); }
  });

  app.post("/api/human-approval/unlock", requireAuth, async (req, res) => {
    try {
      if (req.get("X-Actor")) throw AppError.forbidden("approval-requires-human");
      const result = await humanApproval.unlock(req.body?.password);
      res.setHeader("Cache-Control", "no-store");
      res.json(result);
    } catch (error) { sendAppError(res, error, req); }
  });

  app.post("/api/human-approval/lock", requireAuth, (req, res) => {
    try {
      humanApproval.lock(req.get("X-Lintaya-Approval"));
      res.setHeader("Cache-Control", "no-store");
      res.json({ ok: true });
    } catch (error) { sendAppError(res, error, req); }
  });
}

module.exports = { registerHumanApprovalRoutes, COMMAND };
