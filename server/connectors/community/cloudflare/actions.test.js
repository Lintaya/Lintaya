const assert = require("node:assert/strict");
const { test } = require("node:test");

const { createActionRegistry } = require("../../../core/actions/registry");
const { createActionExecutor } = require("../../../core/actions/execute");
const { registerCloudflareActions } = require("./actions");

const sample = {
  range: { days: 7, start: "2026-08-09T00:00:00.000Z", end: "2026-08-16T00:00:00.000Z" },
  totals: { visits: 15, pageViews: 45 },
  hosts: [{ host: "www.example.test", visits: 15, pageViews: 45 }],
  daily: [{ date: "2026-08-15", host: "www.example.test", visits: 15, pageViews: 45 }],
  topPages: [{ host: "www.example.test", path: "/", pageViews: 45 }],
  topReferrers: [{ referrer: "", pageViews: 45 }],
  topCountries: [{ country: "MX", pageViews: 45 }],
};

function makeKv(seed = {}) {
  const rows = new Map(Object.entries(seed));
  return {
    kvGet: (key) => (rows.has(key) ? { value: rows.get(key) } : null),
    kvSet: (key, value) => rows.set(key, value),
  };
}

function setup({ analytics = async () => sample, verify = async () => ({ status: "active" }) } = {}) {
  const registry = createActionRegistry();
  registerCloudflareActions({ registry, analytics, verify, now: () => 0, isoNow: () => "2026-08-25T00:00:00.000Z" });
  const { kvGet, kvSet } = makeKv({ "connector-config-cloudflare": { accountId: "0123456789abcdef0123456789abcdef", apiToken: "t" } });
  const executeAction = createActionExecutor({ registry, kvGet, kvSet, connectorLog: () => {}, resolveConnectorType: () => "cloudflare" });
  return { executeAction, kvGet, registry };
}

test("registerCloudflareActions registers status, sync and web-analytics", () => {
  const { registry } = setup();
  assert.deepEqual(registry.listActionsForType("cloudflare").map((a) => a.id).sort(), ["status", "sync", "web-analytics"]);
  assert.equal(registry.getAction("cloudflare", "status").effect, "read");
  assert.equal(registry.getAction("cloudflare", "sync").effect, "write");
  assert.equal(registry.getAction("cloudflare", "web-analytics").effect, "read");
});

test("cloudflare.sync stores the data and reports totals", async () => {
  const { executeAction, kvGet } = setup();
  const result = await executeAction({ connectionId: "cloudflare", actionId: "sync", input: {} });
  assert.deepEqual(result.result, { siteCount: 1, visits: 15, pageViews: 45, days: 7, syncedAt: "2026-08-25T00:00:00.000Z" });
  assert.equal(kvGet("connector-data-cloudflare").value.webAnalytics.totals.visits, 15);
});

test("cloudflare.web-analytics reads the requested range and site", async () => {
  let options = null;
  const { executeAction } = setup({ analytics: async (cfg, o) => { options = o; return sample; } });
  const result = await executeAction({ connectionId: "cloudflare", actionId: "web-analytics", input: { days: 30, host: "www.example.test" } });
  assert.equal(result.ok, true);
  assert.equal(options.days, 30);
  assert.equal(options.host, "www.example.test");
});

test("cloudflare.web-analytics rejects a range over 30 days before calling Cloudflare", async () => {
  let called = false;
  const { executeAction } = setup({ analytics: async () => { called = true; return sample; } });
  await assert.rejects(
    () => executeAction({ connectionId: "cloudflare", actionId: "web-analytics", input: { days: 90 } }),
    (error) => error.code === "BAD_REQUEST",
  );
  assert.equal(called, false);
});
