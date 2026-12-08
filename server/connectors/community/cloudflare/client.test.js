const assert = require("node:assert/strict");
const test = require("node:test");

const { clampDays, cloudflareGraphql, fetchWebAnalytics, verifyCloudflareToken } = require("./client");

const CFG = { accountId: "0123456789abcdef0123456789abcdef", apiToken: "cf-token-test" };
const NOW = Date.parse("2026-08-16T12:00:00.000Z");

const graphqlAnswer = {
  data: {
    viewer: {
      accounts: [{
        byHost: [
          { count: 40, sum: { visits: 12 }, dimensions: { requestHost: "www.example.test" } },
          { count: 5, sum: { visits: 3 }, dimensions: { requestHost: "shop.example.test" } },
        ],
        byDay: [
          { count: 30, sum: { visits: 9 }, dimensions: { date: "2026-08-15", requestHost: "www.example.test" } },
          { count: 10, sum: { visits: 3 }, dimensions: { date: "2026-08-16", requestHost: "www.example.test" } },
        ],
        topPages: [{ count: 25, dimensions: { requestHost: "www.example.test", requestPath: "/es/" } }],
        topReferrers: [{ count: 20, dimensions: { refererHost: "" } }, { count: 8, dimensions: { refererHost: "search.example.test" } }],
        topCountries: [{ count: 30, dimensions: { countryName: "MX" } }],
      }],
    },
  },
  errors: null,
};

test("fetchWebAnalytics queries the account for the requested window and maps every list", async () => {
  let call = null;
  const request = async (cfg, path, method, body) => { call = { cfg, path, method, body }; return graphqlAnswer; };

  const result = await fetchWebAnalytics(CFG, { days: 7, now: () => NOW, request });

  assert.equal(call.path, "/graphql");
  assert.equal(call.method, "POST");
  assert.equal(call.body.variables.accountTag, CFG.accountId);
  assert.deepEqual(call.body.variables.filter, { datetime_geq: "2026-08-09T12:00:00.000Z", datetime_lt: "2026-08-16T12:00:00.000Z" });
  assert.deepEqual(result.totals, { visits: 15, pageViews: 45 });
  assert.deepEqual(result.hosts[0], { host: "www.example.test", visits: 12, pageViews: 40 });
  assert.equal(result.daily.length, 2);
  assert.deepEqual(result.topPages, [{ host: "www.example.test", path: "/es/", pageViews: 25 }]);
  assert.deepEqual(result.topReferrers[0], { referrer: "", pageViews: 20 }, "direct traffic keeps its empty referrer");
  assert.deepEqual(result.range, { days: 7, start: "2026-08-09T12:00:00.000Z", end: "2026-08-16T12:00:00.000Z" });
});

test("fetchWebAnalytics narrows to one host when asked", async () => {
  let filter = null;
  await fetchWebAnalytics(CFG, { host: "www.example.test", now: () => NOW, request: async (c, p, m, body) => { filter = body.variables.filter; return graphqlAnswer; } });
  assert.equal(filter.requestHost, "www.example.test");
});

test("clampDays keeps the window between 1 and 30 days", () => {
  assert.equal(clampDays(undefined), 7);
  assert.equal(clampDays("0"), 7);
  assert.equal(clampDays(3), 3);
  assert.equal(clampDays(400), 30);
});

test("GraphQL errors are thrown, not read as zero visits", async () => {
  const request = async () => ({ data: null, errors: [{ message: "not authorized for that account" }] });
  await assert.rejects(() => cloudflareGraphql(CFG, "query", {}, { request }), (error) => error.status === 403 && /not authorized/.test(error.message));
  await assert.rejects(() => fetchWebAnalytics(CFG, { request }), (error) => error.status === 403);
});

test("an account the token cannot see is an error", async () => {
  const request = async () => ({ data: { viewer: { accounts: [] } }, errors: null });
  await assert.rejects(() => fetchWebAnalytics(CFG, { request }), /cannot see this account/);
});

test("fetchWebAnalytics requires the account ID", async () => {
  await assert.rejects(() => fetchWebAnalytics({ apiToken: "t" }, { request: async () => graphqlAnswer }), /accountId/);
});

test("verifyCloudflareToken accepts an active token and rejects any other state", async () => {
  assert.deepEqual(
    await verifyCloudflareToken(CFG, { request: async (cfg, path) => { assert.equal(path, "/user/tokens/verify"); return { result: { status: "active" } }; } }),
    { status: "active", expiresOn: null },
  );
  await assert.rejects(() => verifyCloudflareToken(CFG, { request: async () => ({ result: { status: "expired" } }) }), (error) => error.status === 401);
});
