const { createReader, readAgents } = require("./client");

function registerHerdrRoutes(options) {
  const { app, requireAuth, kvGet, kvSet, connectorLog, execFile } = options;
  const { createConnectorLogger, createConnectorStore, guardAsyncRoute } = options.sdk || require("../../sdk");
  const store = createConnectorStore({ id: "herdr", kvGet, kvSet });
  const log = createConnectorLogger({ id: "herdr", write: connectorLog });
  const read = execFile ? createReader({ run: execFile }) : readAgents;
  const base = "/api/connectors/herdr";
  const enabled = () => store.getConfig()?.enabled === true;
  const control = options.herdrControl;
  const canControl = () => control?.enabled === true && enabled();
  if (control) require("./control").registerControl({ app, base, requireAuth, control, canControl, execFile, guardAsyncRoute });
  const config = () => {
    const active = enabled();
    return { configured: active, enabled: active };
  };
  const audit = req => ({ actor: req.get?.("X-Actor") || undefined });

  app.get(base + "/config", requireAuth, (req, res) => res.json(config()));
  app.post(base + "/config", requireAuth, (req, res) => {
    if (typeof req.body?.enabled !== "boolean" || Object.keys(req.body).length !== 1) {
      return res.status(400).json({ error: "invalid-config" });
    }
    const active = req.body.enabled;
    store.setConfig(active ? { enabled: true } : null);
    store.setStatus(null);
    if (!active) read(false);
    log("ok", active ? "Herdr enabled" : "Herdr disabled", audit(req));
    res.json({ ok: true, ...config() });
  });

  const snapshot = async () => {
    const value = await read(enabled());
    return enabled() ? value : read(false);
  };
  app.get(base + "/agents", requireAuth, guardAsyncRoute(async (req, res) => {
    res.set?.("Cache-Control", "no-store");
    res.json({ ...await snapshot(), control: { enabled: canControl(), local: !!control?.isLocalRequest(req) } });
  }));
  for (const action of ["test", "sync"]) {
    app.post(base + "/" + action, requireAuth, guardAsyncRoute(async (req, res) => {
      const start = Date.now();
      const { enabled, available, checkedAt, errorCode, agents } = await snapshot();
      if (!enabled) return res.status(400).json({ ok: false, error: "connector-not-configured" });
      const latency = (Date.now() - start) + "ms";
      const status = { status: available ? "ok" : "error", latency, lastError: errorCode, lastErrorCode: errorCode };
      if (action === "test") status.lastTest = checkedAt;
      else if (available) Object.assign(status, { lastSync: checkedAt, itemsSynced: agents.length });
      store.setStatus({ ...store.getStatus(), ...status });
      log(available ? "ok" : "err", action + " · " + (errorCode || "ok"), audit(req));
      res.status(available ? 200 : 502).json({ ok: available, latency, error: errorCode, errorCode,
        itemsSynced: agents.length, syncedAt: checkedAt });
    }));
  }
}

module.exports = { registerHerdrRoutes };
