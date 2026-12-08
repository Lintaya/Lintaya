const {
  fetchWebAnalytics,
  verifyCloudflareToken,
} = require("./client");

const SECRET_FIELDS = ["apiToken"];
const ACCOUNT_ID = /^[0-9a-f]{32}$/i;
const SYNC_DAYS = 7;

function cloudflareErrorDetails(error) {
  if (error?.status === 401) return { code: "connectors.cloudflare.tokenRejected", message: "Cloudflare rejected the API token (invalid, expired or revoked)." };
  if (error?.status === 403) return { code: "connectors.cloudflare.permissionDenied", message: `The token cannot read Web Analytics for this account: it needs "Account Analytics: Read" on it. ${error.message || ""}`.trim() };
  return { code: null, message: error?.message || String(error) };
}

const formatCount = (n) => Number(n || 0).toLocaleString("es");

function registerCloudflareRoutes(options) {
  const {
    app,
    requireAuth,
    kvGet,
    kvSet,
    connectorLog,
    analytics = fetchWebAnalytics,
    verify = verifyCloudflareToken,
    now = Date.now,
    isoNow = () => new Date().toISOString(),
    // Otra cuenta de Cloudflare reutiliza este módulo con otro id (manifest
    // "instantiable", ver server/connectors/loader.js).
    id = "cloudflare",
  } = options || {};
  const sdk = options?.sdk || require("../../sdk");
  const { createConnectorLogger, createConnectorStore, guardAsyncRoute, redactText, registerBlockRoute } = sdk;

  for (const [name, dependency] of Object.entries({ app, requireAuth, kvGet, kvSet, connectorLog })) {
    if (!dependency) throw new TypeError(`registerCloudflareRoutes requires ${name}`);
  }

  const store = createConnectorStore({ id, kvGet, kvSet });
  const secretsOf = (cfg) => SECRET_FIELDS.map((field) => cfg?.[field]);
  const log = createConnectorLogger({ id, write: connectorLog, getSecrets: () => secretsOf(store.getConfig()) });

  const fail = (res, cfg, error, startedAt, extra = {}) => {
    const latency = `${Math.max(0, now() - startedAt)}ms`;
    const details = cloudflareErrorDetails(error);
    const message = redactText(details.message, secretsOf(cfg));
    store.setStatus({ status: "error", latency, ...extra, lastError: message, lastErrorCode: details.code, lastErrorParams: {} });
    return { latency, message, details };
  };

  app.get(`/api/connectors/${id}/config`, requireAuth, (req, res) => {
    const cfg = store.getConfig();
    if (!cfg) return res.json({ configured: false });
    return res.json({ configured: true, accountId: cfg.accountId || "", hasApiToken: !!cfg.apiToken });
  });

  // El token es opcional al volver a guardar: en blanco conserva el que había,
  // así cambiar el Account ID no obliga a pegar otra vez un secreto.
  app.post(`/api/connectors/${id}/config`, requireAuth, (req, res) => {
    const { accountId, apiToken } = req.body || {};
    const current = store.getConfig() || {};
    const account = String(accountId || "").trim();
    if (!ACCOUNT_ID.test(account)) {
      log("err", "Config save failed: accountId must be the 32-character account ID");
      return res.status(400).json({ error: "accountId must be the 32-character Cloudflare account ID" });
    }
    const token = String(apiToken || "").trim() || current.apiToken || "";
    if (!token) {
      log("err", "Config save failed: apiToken is required");
      return res.status(400).json({ error: "apiToken is required" });
    }
    store.setConfig({ accountId: account.toLowerCase(), apiToken: token });
    log("ok", "Config saved");
    return res.json({ ok: true });
  });

  // Dos pruebas: que el token esté activo y que pueda leer la analítica de la
  // cuenta (un día basta). Un token válido sin el permiso fallaría en el sync.
  app.post(`/api/connectors/${id}/test`, requireAuth, guardAsyncRoute(async (req, res) => {
    const cfg = store.getConfig();
    if (!cfg) return res.status(400).json({ ok: false, error: "connector-not-configured" });
    const startedAt = now();
    try {
      await verify(cfg);
      const probe = await analytics(cfg, { days: 1, now });
      const latency = `${Math.max(0, now() - startedAt)}ms`;
      const sites = probe.hosts.length;
      store.setStatus({ status: "ok", latency, lastTest: isoNow(), lastError: null, userCode: "connectors.cloudflare.analyticsReadable", userParams: { sites } });
      log("ok", `Test OK · ${sites} sites with visits in the last 24 h · ${latency}`);
      return res.json({ ok: true, latency, sites, userCode: "connectors.cloudflare.analyticsReadable", userParams: { sites } });
    } catch (error) {
      const { latency, message, details } = fail(res, cfg, error, startedAt, { lastTest: isoNow() });
      log("err", `Test FAIL · ${message}`);
      return res.status(502).json({ ok: false, error: message, errorCode: details.code, errorParams: {}, latency });
    }
  }));

  app.post(`/api/connectors/${id}/sync`, requireAuth, guardAsyncRoute(async (req, res) => {
    const cfg = store.getConfig();
    if (!cfg) return res.status(400).json({ error: "connector-not-configured" });
    const startedAt = now();
    try {
      const webAnalytics = await analytics(cfg, { days: SYNC_DAYS, now });
      const latency = `${Math.max(0, now() - startedAt)}ms`;
      const syncedAt = isoNow();
      store.setData({ webAnalytics, syncedAt });
      store.setStatus({ status: "ok", latency, lastSync: syncedAt, lastError: null, itemsSynced: webAnalytics.hosts.length });
      log("ok", `Sync OK · ${webAnalytics.hosts.length} sites, ${webAnalytics.totals.visits} visits in ${SYNC_DAYS} days · ${latency}`);
      return res.json({
        ok: true, latency, syncedAt,
        sites: webAnalytics.hosts.length,
        visits: webAnalytics.totals.visits,
        pageViews: webAnalytics.totals.pageViews,
        days: SYNC_DAYS,
      });
    } catch (error) {
      const { latency, message, details } = fail(res, cfg, error, startedAt, { lastSync: isoNow() });
      log("err", `Sync FAIL · ${message}`);
      return res.status(502).json({ ok: false, error: message, errorCode: details.code, errorParams: {}, latency });
    }
  }));

  // Consulta en vivo con otro rango o un solo sitio. No toca el caché del sync.
  app.get(`/api/connectors/${id}/web-analytics`, requireAuth, guardAsyncRoute(async (req, res) => {
    const cfg = store.getConfig();
    if (!cfg) return res.status(400).json({ error: "connector-not-configured" });
    const host = typeof req.query?.host === "string" && req.query.host.trim() ? req.query.host.trim() : null;
    try {
      return res.json(await analytics(cfg, { days: req.query?.days, host, now }));
    } catch (error) {
      const details = cloudflareErrorDetails(error);
      return res.status(502).json({ error: redactText(details.message, secretsOf(cfg)), errorCode: details.code });
    }
  }));

  const synced = () => {
    if (!store.getConfig()) return null;
    return store.getData()?.webAnalytics || null;
  };
  const limitOf = (req, fallback) => Math.max(1, Math.min(50, Number.parseInt(req?.query?.limit, 10) || fallback));

  registerBlockRoute({
    app, requireAuth, id, blockId: "visits-by-site",
    getBlock: (req) => {
      if (!store.getConfig()) return null;
      const data = synced();
      const days = data?.range?.days || SYNC_DAYS;
      return {
        updatedAt: store.getData()?.syncedAt || null,
        emptyMessage: data ? `Sin visitas en los últimos ${days} días.` : undefined,
        items: (data?.hosts || []).slice(0, limitOf(req, 10)).map((h) => ({
          id: h.host,
          title: h.host,
          subtitle: `${formatCount(h.visits)} visitas · ${formatCount(h.pageViews)} páginas vistas · ${days} días`,
          url: `https://${h.host}/`,
          badge: { text: formatCount(h.visits), color: "#f38020" },
        })),
      };
    },
  });

  registerBlockRoute({
    app, requireAuth, id, blockId: "top-pages",
    getBlock: (req) => {
      if (!store.getConfig()) return null;
      const data = synced();
      const days = data?.range?.days || SYNC_DAYS;
      return {
        updatedAt: store.getData()?.syncedAt || null,
        emptyMessage: data ? `Sin páginas vistas en los últimos ${days} días.` : undefined,
        items: (data?.topPages || []).slice(0, limitOf(req, 10)).map((p) => ({
          id: `${p.host}${p.path}`,
          title: `${p.host}${p.path}`,
          subtitle: `${formatCount(p.pageViews)} páginas vistas · ${days} días`,
          url: `https://${p.host}${p.path}`,
        })),
      };
    },
  });
}

module.exports = {
  SECRET_FIELDS,
  SYNC_DAYS,
  cloudflareErrorDetails,
  registerCloudflareRoutes,
};
