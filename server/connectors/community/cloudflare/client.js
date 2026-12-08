const { requestJson } = require("../../sdk");

const DEFAULT_BASE_URL = "https://api.cloudflare.com/client/v4";
const MAX_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

function cloudflareRequest(cfg, apiPath, method = "GET", body = null) {
  return requestJson({
    baseUrl: cfg?.baseUrl || DEFAULT_BASE_URL,
    path: apiPath,
    method,
    body,
    headers: {
      Authorization: `Bearer ${cfg?.apiToken}`,
      Accept: "application/json",
      "User-Agent": "lintaya",
    },
  });
}

// Cloudflare's GraphQL Analytics API answers 200 even when the query fails:
// the failure travels in `errors` (a token without "Account Analytics: Read",
// an account the token cannot see, a range the plan does not keep). Those are
// turned into a thrown error so a bad token never reads as "0 visits".
async function cloudflareGraphql(cfg, query, variables, { request = cloudflareRequest } = {}) {
  const response = await request(cfg, "/graphql", "POST", { query, variables });
  const errors = Array.isArray(response?.errors) ? response.errors.filter(Boolean) : [];
  if (errors.length) {
    const message = errors.map((e) => e.message || String(e)).join("; ");
    const error = new Error(`Cloudflare GraphQL: ${message}`);
    error.status = /not authorized|authentication|permission/i.test(message) ? 403 : 400;
    throw error;
  }
  return response?.data || null;
}

// Web Analytics (RUM) for every site of the account, grouped by host. Grouping
// by requestHost instead of siteTag means the token only needs "Account
// Analytics: Read": listing the sites themselves would need another permission,
// and the host is what a person recognises anyway.
const WEB_ANALYTICS_QUERY = `query LintayaWebAnalytics($accountTag: string!, $filter: AccountRumPageloadEventsAdaptiveGroupsFilter_InputObject!) {
  viewer {
    accounts(filter: { accountTag: $accountTag }) {
      byHost: rumPageloadEventsAdaptiveGroups(limit: 100, filter: $filter, orderBy: [count_DESC]) {
        count
        sum { visits }
        dimensions { requestHost }
      }
      byDay: rumPageloadEventsAdaptiveGroups(limit: 3100, filter: $filter, orderBy: [date_ASC]) {
        count
        sum { visits }
        dimensions { date requestHost }
      }
      topPages: rumPageloadEventsAdaptiveGroups(limit: 20, filter: $filter, orderBy: [count_DESC]) {
        count
        dimensions { requestHost requestPath }
      }
      topReferrers: rumPageloadEventsAdaptiveGroups(limit: 10, filter: $filter, orderBy: [count_DESC]) {
        count
        dimensions { refererHost }
      }
      topCountries: rumPageloadEventsAdaptiveGroups(limit: 10, filter: $filter, orderBy: [count_DESC]) {
        count
        dimensions { countryName }
      }
    }
  }
}`;

function clampDays(days) {
  const n = Number.parseInt(days, 10);
  if (!Number.isFinite(n) || n < 1) return 7;
  return Math.min(n, MAX_DAYS);
}

const num = (value) => (Number.isFinite(Number(value)) ? Number(value) : 0);

// `days` back from `now`. `host`, when given, narrows every list to one site.
async function fetchWebAnalytics(cfg, { days = 7, host = null, now = Date.now, request } = {}) {
  const accountId = String(cfg?.accountId || "").trim();
  if (!accountId) throw new Error("accountId is required");
  const span = clampDays(days);
  const end = new Date(now());
  const start = new Date(end.getTime() - span * DAY_MS);
  const filter = { datetime_geq: start.toISOString(), datetime_lt: end.toISOString() };
  if (host) filter.requestHost = String(host);

  const data = await cloudflareGraphql(cfg, WEB_ANALYTICS_QUERY, { accountTag: accountId, filter }, { request });
  const account = data?.viewer?.accounts?.[0];
  if (!account) throw Object.assign(new Error("Cloudflare GraphQL: the token cannot see this account"), { status: 403 });

  const hosts = (account.byHost || [])
    .map((g) => ({ host: g.dimensions?.requestHost || "", pageViews: num(g.count), visits: num(g.sum?.visits) }))
    .filter((h) => h.host);
  const daily = (account.byDay || [])
    .map((g) => ({ date: g.dimensions?.date || "", host: g.dimensions?.requestHost || "", pageViews: num(g.count), visits: num(g.sum?.visits) }))
    .filter((d) => d.date && d.host);
  const topPages = (account.topPages || [])
    .map((g) => ({ host: g.dimensions?.requestHost || "", path: g.dimensions?.requestPath || "/", pageViews: num(g.count) }))
    .filter((p) => p.host);
  // An empty refererHost is direct traffic (typed URL, bookmark, an app).
  const topReferrers = (account.topReferrers || [])
    .map((g) => ({ referrer: g.dimensions?.refererHost || "", pageViews: num(g.count) }));
  const topCountries = (account.topCountries || [])
    .map((g) => ({ country: g.dimensions?.countryName || "", pageViews: num(g.count) }))
    .filter((c) => c.country);

  return {
    range: { days: span, start: start.toISOString(), end: end.toISOString() },
    totals: {
      pageViews: hosts.reduce((sum, h) => sum + h.pageViews, 0),
      visits: hosts.reduce((sum, h) => sum + h.visits, 0),
    },
    hosts,
    daily,
    topPages,
    topReferrers,
    topCountries,
  };
}

// The token's own check (GET /user/tokens/verify) proves the token is valid
// and active without needing any extra permission. Whether it can read
// analytics is proven by the sync that follows.
async function verifyCloudflareToken(cfg, { request = cloudflareRequest } = {}) {
  const response = await request(cfg, "/user/tokens/verify");
  const status = response?.result?.status || null;
  if (status !== "active") {
    throw Object.assign(new Error(`Cloudflare API token is ${status || "not valid"}`), { status: 401 });
  }
  return { status, expiresOn: response?.result?.expires_on || null };
}

module.exports = {
  DEFAULT_BASE_URL,
  MAX_DAYS,
  WEB_ANALYTICS_QUERY,
  clampDays,
  cloudflareGraphql,
  cloudflareRequest,
  fetchWebAnalytics,
  verifyCloudflareToken,
};
