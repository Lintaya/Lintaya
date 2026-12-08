const assert = require("node:assert/strict");
const test = require("node:test");

const { registerCloudflareRoutes } = require("./routes");
const { createRouteHarness } = require("../../sdk/test-harness");

const NOW = Date.parse("2026-08-16T12:00:00.000Z");
const ACCOUNT = "0123456789abcdef0123456789abcdef";

const sample = {
  range: { days: 7, start: "2026-08-09T12:00:00.000Z", end: "2026-08-16T12:00:00.000Z" },
  totals: { visits: 15, pageViews: 45 },
  hosts: [{ host: "www.example.test", visits: 12, pageViews: 40 }, { host: "shop.example.test", visits: 3, pageViews: 5 }],
  daily: [],
  topPages: [{ host: "www.example.test", path: "/es/", pageViews: 25 }],
  topReferrers: [],
  topCountries: [],
};

const createHarness = createRouteHarness(registerCloudflareRoutes, {
  mode: "envelope",
  setup: () => ({
    defaults: {
      sdk: require("../../sdk"),
      now: () => NOW,
      isoNow: () => "2026-08-16T12:00:00.000Z",
      verify: async () => ({ status: "active" }),
      analytics: async () => sample,
    },
  }),
});

test("configuration never returns the API token", async () => {
  const harness = createHarness();
  harness.values.set("connector-config-cloudflare", { accountId: ACCOUNT, apiToken: "cf-must-not-leak" });
  const response = await harness.invoke("GET", "/api/connectors/cloudflare/config");
  assert.equal(JSON.stringify(response.body).includes("must-not-leak"), false);
  assert.deepEqual(response.body, { configured: true, accountId: ACCOUNT, hasApiToken: true });
});

test("an unconfigured connector says so instead of erroring", async () => {
  const harness = createHarness();
  const response = await harness.invoke("GET", "/api/connectors/cloudflare/config");
  assert.deepEqual(response.body, { configured: false });
});

test("configuration needs a 32-character account ID and a token", async () => {
  const harness = createHarness();
  const badAccount = await harness.invoke("POST", "/api/connectors/cloudflare/config", { body: { accountId: "example", apiToken: "t" } });
  assert.equal(badAccount.status, 400);
  const noToken = await harness.invoke("POST", "/api/connectors/cloudflare/config", { body: { accountId: ACCOUNT } });
  assert.equal(noToken.status, 400);
  const ok = await harness.invoke("POST", "/api/connectors/cloudflare/config", { body: { accountId: ACCOUNT.toUpperCase(), apiToken: "t" } });
  assert.equal(ok.status, 200);
});

test("saving again with an empty token keeps the stored one", async () => {
  const harness = createHarness();
  harness.values.set("connector-config-cloudflare", { accountId: ACCOUNT, apiToken: "kept-token" });
  const response = await harness.invoke("POST", "/api/connectors/cloudflare/config", { body: { accountId: ACCOUNT, apiToken: "" } });
  assert.equal(response.status, 200);
  const config = await harness.invoke("GET", "/api/connectors/cloudflare/config");
  assert.equal(config.body.hasApiToken, true);
});

test("test checks the token and that analytics can be read", async () => {
  const calls = [];
  const harness = createHarness({
    verify: async () => { calls.push("verify"); return { status: "active" }; },
    analytics: async (cfg, options) => { calls.push(`analytics:${options.days}`); return sample; },
  });
  harness.values.set("connector-config-cloudflare", { accountId: ACCOUNT, apiToken: "t" });
  const response = await harness.invoke("POST", "/api/connectors/cloudflare/test");
  assert.equal(response.body.ok, true);
  assert.equal(response.body.sites, 2);
  assert.deepEqual(calls, ["verify", "analytics:1"]);
});

test("a token without analytics permission fails the test with a clear, redacted message", async () => {
  const harness = createHarness({
    analytics: async () => { throw Object.assign(new Error("Cloudflare GraphQL: not authorized (token secret-cf-token)"), { status: 403 }); },
  });
  harness.values.set("connector-config-cloudflare", { accountId: ACCOUNT, apiToken: "secret-cf-token" });
  const response = await harness.invoke("POST", "/api/connectors/cloudflare/test");
  assert.equal(response.status, 502);
  assert.equal(response.body.errorCode, "connectors.cloudflare.permissionDenied");
  assert.match(response.body.error, /Account Analytics: Read/);
  assert.equal(response.body.error.includes("secret-cf-token"), false);
});

test("sync stores seven days of analytics and the blocks read them", async () => {
  const harness = createHarness();
  harness.values.set("connector-config-cloudflare", { accountId: ACCOUNT, apiToken: "t" });
  const sync = await harness.invoke("POST", "/api/connectors/cloudflare/sync");
  assert.equal(sync.body.ok, true);
  assert.equal(sync.body.visits, 15);
  assert.equal(sync.body.sites, 2);

  const sites = await harness.invoke("GET", "/api/connectors/cloudflare/blocks/visits-by-site");
  assert.equal(sites.body.items.length, 2);
  assert.equal(sites.body.items[0].title, "www.example.test");
  assert.equal(sites.body.items[0].url, "https://www.example.test/");
  assert.match(sites.body.items[0].subtitle, /12 visitas/);

  const pages = await harness.invoke("GET", "/api/connectors/cloudflare/blocks/top-pages");
  assert.equal(pages.body.items[0].url, "https://www.example.test/es/");
});

test("blocks of an unconfigured connector report it", async () => {
  const harness = createHarness();
  const response = await harness.invoke("GET", "/api/connectors/cloudflare/blocks/visits-by-site");
  assert.equal(response.status, 400);
});

test("the live endpoint passes the range and host through", async () => {
  let options = null;
  const harness = createHarness({ analytics: async (cfg, o) => { options = o; return sample; } });
  harness.values.set("connector-config-cloudflare", { accountId: ACCOUNT, apiToken: "t" });
  const response = await harness.invoke("GET", "/api/connectors/cloudflare/web-analytics", { query: { days: "30", host: "www.example.test" } });
  assert.equal(response.status, 200);
  assert.equal(options.days, "30");
  assert.equal(options.host, "www.example.test");
});
