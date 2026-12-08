// Cloudflare's actions (ADR-011): the same client calls the /test and /sync
// routes make, so an agent and the UI see the same numbers.
const { MAX_DAYS, fetchWebAnalytics, verifyCloudflareToken } = require("./client");
const { SYNC_DAYS } = require("./routes");

const EMPTY_INPUT_SCHEMA = { type: "object", additionalProperties: false };

const STATUS_OUTPUT_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["status", "latency", "sites"],
  properties: {
    status: { type: "string" },
    latency: { type: "string" },
    sites: { type: "integer", minimum: 0 },
  },
};

const SYNC_OUTPUT_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["siteCount", "visits", "pageViews", "days", "syncedAt"],
  properties: {
    siteCount: { type: "integer", minimum: 0 },
    visits: { type: "integer", minimum: 0 },
    pageViews: { type: "integer", minimum: 0 },
    days: { type: "integer", minimum: 1 },
    syncedAt: { type: "string" },
  },
};

const WEB_ANALYTICS_INPUT_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    days: { type: "integer", minimum: 1, maximum: MAX_DAYS, description: `How many days back, up to ${MAX_DAYS} (default 7).` },
    host: { type: "string", minLength: 1, pattern: "^[A-Za-z0-9.-]+$", description: "Only this site, e.g. www.example.com." },
  },
};

const count = { type: "integer", minimum: 0 };
const WEB_ANALYTICS_OUTPUT_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["range", "totals", "hosts", "daily", "topPages", "topReferrers", "topCountries"],
  properties: {
    range: {
      type: "object", additionalProperties: false, required: ["days", "start", "end"],
      properties: { days: count, start: { type: "string" }, end: { type: "string" } },
    },
    totals: {
      type: "object", additionalProperties: false, required: ["visits", "pageViews"],
      properties: { visits: count, pageViews: count },
    },
    hosts: { type: "array", items: { type: "object", additionalProperties: false, required: ["host", "visits", "pageViews"], properties: { host: { type: "string" }, visits: count, pageViews: count } } },
    daily: { type: "array", items: { type: "object", additionalProperties: false, required: ["date", "host", "visits", "pageViews"], properties: { date: { type: "string" }, host: { type: "string" }, visits: count, pageViews: count } } },
    topPages: { type: "array", items: { type: "object", additionalProperties: false, required: ["host", "path", "pageViews"], properties: { host: { type: "string" }, path: { type: "string" }, pageViews: count } } },
    topReferrers: { type: "array", items: { type: "object", additionalProperties: false, required: ["referrer", "pageViews"], properties: { referrer: { type: "string" }, pageViews: count } } },
    topCountries: { type: "array", items: { type: "object", additionalProperties: false, required: ["country", "pageViews"], properties: { country: { type: "string" }, pageViews: count } } },
  },
};

function registerCloudflareActions({
  registry,
  analytics = fetchWebAnalytics,
  verify = verifyCloudflareToken,
  now = Date.now,
  isoNow = () => new Date().toISOString(),
}) {
  registry.registerAction({
    id: "status",
    connectorTypeId: "cloudflare",
    title: "Check connection status",
    effect: "read",
    inputSchema: EMPTY_INPUT_SCHEMA,
    outputSchema: STATUS_OUTPUT_SCHEMA,
    handler: async ({ services }) => {
      const cfg = services.store.getConfig();
      const startedAt = now();
      await verify(cfg);
      const probe = await analytics(cfg, { days: 1, now });
      return { status: "ok", latency: `${Math.max(0, now() - startedAt)}ms`, sites: probe.hosts.length };
    },
  });

  registry.registerAction({
    id: "sync",
    connectorTypeId: "cloudflare",
    title: "Sync Web Analytics (last 7 days)",
    effect: "write",
    inputSchema: EMPTY_INPUT_SCHEMA,
    outputSchema: SYNC_OUTPUT_SCHEMA,
    handler: async ({ services }) => {
      const cfg = services.store.getConfig();
      const webAnalytics = await analytics(cfg, { days: SYNC_DAYS, now });
      const syncedAt = isoNow();
      services.store.setData({ webAnalytics, syncedAt });
      services.store.setStatus({ status: "ok", lastSync: syncedAt, lastError: null, itemsSynced: webAnalytics.hosts.length });
      return { siteCount: webAnalytics.hosts.length, visits: webAnalytics.totals.visits, pageViews: webAnalytics.totals.pageViews, days: SYNC_DAYS, syncedAt };
    },
  });

  // Lectura en vivo, con el rango y el sitio que pida quien llama.
  registry.registerAction({
    id: "web-analytics",
    connectorTypeId: "cloudflare",
    title: "Read Web Analytics visits",
    effect: "read",
    inputSchema: WEB_ANALYTICS_INPUT_SCHEMA,
    outputSchema: WEB_ANALYTICS_OUTPUT_SCHEMA,
    handler: async ({ services, input }) => {
      const cfg = services.store.getConfig();
      return analytics(cfg, { days: input?.days ?? 7, host: input?.host || null, now });
    },
  });
}

module.exports = { registerCloudflareActions };
