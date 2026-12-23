const { AppError } = require("../core/errors");

function registerDoctorRoutes({ app, requireAuth, doctor, sendAppError }) {
  for (const [method, route, read] of [
    ["get", "/api/doctor", () => doctor.getReport()],
    ["post", "/api/doctor/run", () => doctor.run()],
  ]) app[method](route, requireAuth, async (req, res) => {
    res.set("Cache-Control", "no-store");
    try { res.json(await read()); }
    catch { sendAppError(res, new AppError("doctor-check-failed", { code: "DOCTOR_FAILED", status: 500 }), req); }
  });
}

module.exports = { registerDoctorRoutes };
