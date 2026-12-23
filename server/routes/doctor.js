const { AppError } = require("../core/errors");
const { VERSION_CHECK_SETTINGS_KEY, VERSION_CHECK_CACHE_KEY } = require("../core/services/version-check");

function registerDoctorRoutes({ app, requireAuth, doctor, sendAppError, kvGet, kvSet, auditActivity }) {
  for (const [method, route, read] of [
    ["get", "/api/doctor", () => doctor.getReport()],
    ["post", "/api/doctor/run", () => doctor.run()],
  ]) app[method](route, requireAuth, async (req, res) => {
    res.set("Cache-Control", "no-store");
    try { res.json(await read()); }
    catch { sendAppError(res, new AppError("doctor-check-failed", { code: "DOCTOR_FAILED", status: 500 }), req); }
  });

  // The update check is the only thing in Lintaya that reaches the internet on
  // its own, so it is a setting the user turns on, not a default. Off is the
  // absence of the key, which is also what a fresh install has.
  if (!kvGet || !kvSet) return;
  app.get("/api/settings/version-check", requireAuth, (req, res) => {
    res.set("Cache-Control", "no-store");
    res.json({ enabled: kvGet(VERSION_CHECK_SETTINGS_KEY)?.value?.enabled === true });
  });
  app.put("/api/settings/version-check", requireAuth,
    auditActivity ? auditActivity({ provider: "settings", action: "Cambiar comprobación de versión" }) : (req, res, next) => next(),
    (req, res) => {
      const enabled = req.body?.enabled;
      if (typeof enabled !== "boolean") {
        return sendAppError(res, AppError.badRequest("version-check-enabled-must-be-boolean"), req);
      }
      kvSet(VERSION_CHECK_SETTINGS_KEY, { enabled });
      // Turning it on or off discards the cached answer, so the next Doctor run
      // reports the truth instead of a stale verdict from before the change.
      kvSet(VERSION_CHECK_CACHE_KEY, null);
      res.locals.auditMessage = enabled ? "Activar comprobación de versión" : "Desactivar comprobación de versión";
      res.json({ enabled });
    });
}

module.exports = { registerDoctorRoutes };
