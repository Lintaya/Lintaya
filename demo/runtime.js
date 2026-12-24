// The public demo: Lintaya's own route modules running in the visitor's browser
// over an in-memory store. There is no server behind it. Each tab has its own
// data and a reload starts again from the sample (demo/fixtures.js).
//
// Closed by default: only the paths registered below answer. The vault, SSH,
// backups and saving a connection are not here at all, so there is nothing to
// switch off. scripts/build-demo.mjs turns this file into dist-demo/demo.js.
const { randomUUID } = require("node:crypto");
const { AppError, sendAppError } = require("../server/core/errors");
const assistantTools = require("../server/core/assistant-tools");
const { createBuilderDraft } = require("../server/core/builder-draft");
const { createAgentActivityFeed, registerAgentActivityRoutes } = require("../server/routes/agent-activity");
const { createScreenHub } = require("../server/routes/screen");
const fixtures = require("./fixtures");
const { createAgent } = require("./agent-script");
const { mountBar } = require("./bar");
const { VERSION } = require("./version");

const { L, state } = fixtures;
const VISIT_MS = 12 * 3600 * 1000;

// What app/ leaves out of the menus. Connections stays out because its forms ask
// for credentials, and nobody should type a real one into a public page. The
// floating alert would cover the first screen: the sample request is always there.
window.LINTAYA_DEMO = {
  hidden: ["connectors", "devices", "tags", "sshlogs", "ssh", "documentation", "assistant", "approval-alert", "assignments", "terminal",
    "settings:profile", "settings:ai", "settings:sync", "settings:backup", "settings:doctor"],
};

// ── Starting over on every load ──
try {
  const locale = localStorage.getItem("hq.locale");
  localStorage.clear();
  if (locale) localStorage.setItem("hq.locale", locale);
} catch { /* storage blocked: there was nothing to clear */ }
const asked = new URLSearchParams(location.search).get("lang");
if (asked === "es" || asked === "en") window.I18N.setLocale(asked);
window.HQ_API.setToken("demo"); // not a secret: nothing checks it, but the app waits for one

// ── In-memory key/value store, same contract as server/core/database.js ──
const store = new Map();
const kvGet = key => (store.has(key) ? { value: structuredClone(store.get(key)) } : null);
const kvSet = (key, value) => { store.set(key, structuredClone(value)); };
const kvGetByPrefix = prefix => Object.fromEntries([...store].filter(([key]) => key.startsWith(prefix)).map(([key, value]) => [key, structuredClone(value)]));

// ── The small part of Express that the route modules use ──
const routes = [];
const app = {};
for (const method of ["get", "post", "put", "patch", "delete"]) {
  app[method] = (path, ...handlers) => {
    const names = [];
    const source = path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/:([A-Za-z]+)/g, (_, name) => { names.push(name); return "([^/]+)"; });
    routes.push({ method: method.toUpperCase(), regex: new RegExp(`^${source}$`), names, handlers });
  };
}
const unavailable = () => new AppError(fixtures.unavailable(), { code: "DEMO_UNAVAILABLE", status: 403 });

function dispatch(method, url, headers, rawBody, signal) {
  const route = routes.find(entry => entry.method === method && entry.regex.test(url.pathname));
  return new Promise(resolve => {
    const out = new Headers();
    let status = 200;
    const finish = body => resolve(new Response(status === 204 ? null : body, { status, headers: out }));
    const req = {
      id: randomUUID(), method, path: url.pathname, originalUrl: url.pathname + url.search, headers, signal,
      query: Object.fromEntries(url.searchParams), params: {}, body: {}, get: name => headers[name.toLowerCase()],
    };
    const res = {
      locals: {}, headersSent: false,
      status(code) { status = code; return res; },
      setHeader(name, value) { out.set(name, value); return res; },
      json(value) { if (!out.has("Content-Type")) out.set("Content-Type", "application/json"); finish(JSON.stringify(value)); return res; },
      send(value) { finish(value); return res; },
      stream(body) { finish(body); return res; },
    };
    const fail = error => sendAppError(res, error, req);
    if (!route) return fail(unavailable());
    try {
      if (rawBody) req.body = JSON.parse(rawBody);
      const match = route.regex.exec(url.pathname);
      route.names.forEach((name, index) => { req.params[name] = decodeURIComponent(match[index + 1]); });
    } catch { return fail(AppError.badRequest("invalid-request")); }
    let index = 0;
    const next = error => {
      if (error) return fail(error);
      const handler = route.handlers[index++];
      try { Promise.resolve(handler(req, res, next)).catch(fail); } catch (thrown) { fail(thrown); }
    };
    next();
  });
}

// ── Approvals: same interface as server/core/approval-store.js, without SQLite ──
const approvals = new Map();
const approvalView = row => row && {
  id: row.id, connectionId: row.connection_id, connectorTypeId: row.connector_type_id, actionId: row.action_id, actionTitle: row.action_title,
  input: JSON.parse(row.input_json), inputHash: row.id.replaceAll("-", ""), requester: row.requester, status: row.status,
  requestedAt: row.requested_at, expiresAt: row.expires_at, resolvedAt: row.resolved_at || null, resolvedBy: row.resolved_by || null, failureReason: row.failure_reason || null,
};
function approvalIn(id, status) {
  const row = approvals.get(id);
  if (!row) throw AppError.notFound("approval-not-found");
  if (row.status !== status) throw AppError.conflict("approval-not-pending", { status: row.status });
  return row;
}
const approvalStore = {
  request({ connectionId, connectorTypeId, actionId, actionTitle, input, requester }) {
    const id = randomUUID(), at = Date.now();
    approvals.set(id, {
      id, connection_id: connectionId, connector_type_id: connectorTypeId, action_id: actionId, action_title: actionTitle,
      input_json: JSON.stringify(input ?? {}), requester: requester || "unverified:local", status: "pending", requested_at: at, expires_at: at + VISIT_MS,
    });
    return approvalView(approvals.get(id));
  },
  list: status => [...approvals.values()].filter(row => !status || row.status === status).reverse().map(approvalView),
  get: id => approvalView(approvals.get(id)) || null,
  events: () => [],
  resolve(id, decision, by) {
    const row = Object.assign(approvalIn(id, "pending"), { status: decision === "approve" ? "approved" : "rejected", resolved_at: Date.now(), resolved_by: by });
    return { row, approval: approvalView(row) };
  },
  consume: id => Object.assign(approvalIn(id, "approved"), { status: "executing" }),
  finish(id, ok, reason = null) { Object.assign(approvalIn(id, "executing"), { status: ok ? "succeeded" : "failed", failure_reason: reason }); },
};
// The approval password exists so an agent cannot approve its own work. A
// visitor has none to type, so the dialog is skipped; agents are still refused.
const humanApproval = {
  isConfigured: () => true, verify: () => true, lock() {},
  unlock: async () => ({ token: "demo", expiresAt: Date.now() + VISIT_MS }),
  requireHuman: () => (req, res, next) => next(req.get("X-Actor") ? AppError.forbidden("approval-requires-human") : undefined),
};
Object.defineProperty(window, "__openHumanApprovalDialog", { configurable: false, get: () => () => window.HQ_API.unlockApproval("demo"), set() {} });

// The only action the sample GitHub can run after an approval.
async function executeAction({ actionId, input, approvalId }) {
  approvalStore.consume(approvalId);
  const pull = fixtures.pullRequests().find(entry => entry.projectId === input.project && entry.number === input.number);
  if (actionId !== "merge-pull-request" || !pull) { approvalStore.finish(approvalId, false, "not-found"); throw unavailable(); }
  state.merged.add(pull.id);
  approvalStore.finish(approvalId, true);
  return { ok: true, result: { merged: true } };
}

// ── Lintaya's own routes ──
const pass = (req, res, next) => next();
let clock = null; // set while the past steps are recorded
const feed = createAgentActivityFeed({ now: () => clock ?? Date.now() });
const draft = createBuilderDraft({
  checkTitles: titles => assistantTools.assertBundleTitles({ kvGet }, titles),
  checkContent: assistantTools.assertSecureMediaReferences,
  isConnectorBlock: (connectorId, blockId) => fixtures.connectorBlocks().some(block => block.connectorId === connectorId && block.blockId === blockId),
});
const context = {
  app, requireAuth: pass, auditActivity: () => pass, kvGet, kvSet, kvGetByPrefix, AppError, sendAppError, approvalStore, humanApproval, executeAction, feed, draft,
  runWriteTool: assistantTools.runWriteTool, describeToolCall: assistantTools.describeToolCall, getConnectorInstances: () => [], stmtConnGet: { get: () => null },
};
require("../server/routes/home").registerHomeRoutes(context);
require("../server/routes/custom-blocks").registerCustomBlocksRoutes(context);
require("../server/routes/module-pages").registerModulePagesRoutes(context);
require("../server/routes/dashboards").registerDashboardsRoutes(context);
require("../server/routes/tags").registerTagsRoutes(context);
require("../server/routes/human-approval").registerHumanApprovalRoutes(context);
require("../server/routes/approvals").registerApprovalRoutes(context);
require("../server/routes/builder-draft").registerBuilderDraftRoutes(context);
registerAgentActivityRoutes(context);

// ── Which view the agent opens: the real hub, over a stream made here ──
const hub = createScreenHub();
app.get("/api/screen/events", (req, res) => {
  let disconnect;
  const encoder = new TextEncoder();
  res.setHeader("Content-Type", "text/event-stream");
  res.stream(new ReadableStream({
    start(controller) {
      disconnect = hub.connect((event, data) => controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)));
      req.signal?.addEventListener("abort", () => { disconnect(); try { controller.error(req.signal.reason); } catch { /* already closed */ } });
    },
    cancel() { disconnect?.(); },
  }));
});
app.post("/api/screen/state", (req, res) => { hub.report(String(req.body.screenId), req.body); res.json({ ok: true }); });
app.post("/api/screen/commands/:id/ack", (req, res) => { hub.acknowledge(req.params.id, req.body); res.json({ ok: true }); });

// ── Sample data ──
const get = (path, read) => app.get(path, (req, res) => {
  const value = read(req.params, req.query);
  if (value === undefined) throw AppError.notFound("not-found");
  res.json(value);
});
const project = "/api/connectors/github/projects/:project";
const byState = (list, wanted) => list.filter(entry => !wanted || wanted === "all" || (wanted === "open") === (entry.state === "open"));
const pageOf = (list, { project: id }) => list.filter(entry => entry.projectId === id);

get("/api/about", () => ({ version: VERSION }));
get("/api/doctor", () => ({ ok: true, checks: [] }));
get("/api/settings/ai", () => ({ configured: false }));
get("/api/settings/builder", () => ({ qr: { dynamicEnabled: false } }));
get("/api/settings/qr-base-url", () => ({ baseUrl: "" }));
get("/api/qr-links", () => []);
get("/api/connectors", fixtures.connectors);
get("/api/connectors/modules", fixtures.modules);
get("/api/connectors/status", fixtures.statuses);
get("/api/connectors/github/runtimes", () => ({}));
get("/api/connectors/github/pinned-repos", () => fixtures.projects().filter(entry => entry.settings.pinned).map(({ id, name, path }) => ({ id, name, path })));
get("/api/connectors/github/commits/:sha", ({ sha }) => {
  const commit = fixtures.commits().find(entry => entry.id === sha);
  if (!commit) return undefined;
  const files = commit.files.map(([path, additions, deletions]) => ({ path, status: deletions ? "modified" : "added", additions, deletions }));
  const total = key => files.reduce((sum, file) => sum + file[key], 0);
  return { ...commit, sha, authorLogin: commit.author, files, parents: [], verified: false, stats: { additions: total("additions"), deletions: total("deletions"), total: total("additions") + total("deletions") } };
});
get(`${project}/branches`, ({ project: id }) => ({ branches: ["main", ...pageOf(fixtures.pullRequests(), { project: id }).filter(pull => pull.state === "open").map(pull => pull.sourceBranch)] }));
get(`${project}/tree`, ({ project: id }, { dir = "" }) => {
  const prefix = dir ? `${dir}/` : "", folders = new Set(), files = [];
  for (const path of Object.keys(fixtures.filesOf(id)).filter(entry => entry.startsWith(prefix))) {
    const [name, ...rest] = path.slice(prefix.length).split("/");
    if (rest.length) folders.add(name); else files.push({ name, path });
  }
  return { folders: [...folders].map(name => ({ name, path: prefix + name })), files };
});
get(`${project}/file`, ({ project: id }, { path }) => {
  const content = fixtures.filesOf(id)[path];
  return content === undefined ? undefined : { path, content };
});
get(`${project}/file-commits`, ({ project: id }, { path }) => ({
  commits: pageOf(fixtures.commits(), { project: id }).filter(commit => commit.files.some(([name]) => name === path)).map(commit => ({ ...commit, sha: commit.id, message: commit.title })),
}));
get(`${project}/pipelines`, ({ project: id }) => ({ pipelines: fixtures.pipelines(id) }));
get(`${project}/pipelines/:id/jobs`, ({ project: id, id: pipeline }) => ({ jobs: fixtures.pipelines(id).filter(entry => String(entry.id) === pipeline).flatMap(fixtures.jobs) }));
get(`${project}/jobs/:id/trace`, ({ project: id, id: job }) => ({ trace: fixtures.pipelines(id).flatMap(fixtures.jobs).filter(entry => String(entry.id) === job).flatMap(fixtures.trace) }));
get(`${project}/pull-requests`, (params, { state: wanted }) => ({ pullRequests: byState(pageOf(fixtures.pullRequests(), params), wanted) }));
get(`${project}/pull-requests/:number`, params => pageOf(fixtures.pullRequests(), params).find(pull => String(pull.number) === params.number));
get(`${project}/issues`, (params, { state: wanted }) => ({ issues: byState(pageOf(fixtures.issues(), params), wanted) }));
get(`${project}/issues/:number`, params => {
  const issue = pageOf(fixtures.issues(), params).find(entry => String(entry.number) === params.number);
  return issue && { ...issue, comments: issue.conversation };
});
get(`${project}/stargazers`, ({ project: id }) => ({ projectId: id, total: fixtures.projects().find(entry => entry.id === id)?.stars || 0, truncated: false, stargazers: [] }));
get(`${project}/security-advisories`, () => ({ advisories: [] }));
get(`${project}/code-scanning-alerts`, () => ({ alerts: [] }));
get(`${project}/dependabot-alerts`, () => ({ alerts: [] }));

const GREEN = "#16a34a", RED = "#dc2626", BLUE = "#0891b2", GREY = "#64748b";
const outcome = { success: () => [L("Correcto", "Passed"), GREEN], failed: () => [L("Falló", "Failed"), RED], failure: () => [L("Falló", "Failed"), RED], running: () => [L("En curso", "Running"), BLUE] };
const badge = ([text, color]) => ({ text, color });
const BLOCKS = {
  "recent-commits": () => fixtures.commits().map(c => ({ id: c.id, project: c.projectId, title: c.title, subtitle: `${c.projectName} · ${c.author}`, timestamp: c.date })),
  "recent-deployments": () => fixtures.deployments().map(d => ({ id: String(d.id), project: d.projectId, title: `${d.projectName} → ${d.environment}`, subtitle: d.user, timestamp: d.createdAt, badge: badge(outcome[d.status]()) })),
  "open-pull-requests": () => byState(fixtures.pullRequests(), "open").map(p => ({ id: p.id, project: p.projectId, title: p.title, subtitle: `${p.projectName} #${p.number} · ${p.author}`, timestamp: p.updatedAt,
    badge: badge(p.draft ? [L("Borrador", "Draft"), GREY] : p.checks.failed ? outcome.failed() : [L("Lista", "Ready"), GREEN]) })),
  "open-issues": () => byState(fixtures.issues(), "open").map(i => ({ id: i.id, project: i.projectId, title: i.title, subtitle: `${i.projectName} #${i.number} · ${i.author}`, timestamp: i.updatedAt, badge: badge([i.labels[0], i.labels[0] === "bug" ? RED : BLUE]) })),
  "repos-overview": () => fixtures.projects().map(p => ({ id: p.id, project: p.id, title: p.name, subtitle: p.description, timestamp: p.lastActivityAt, badge: badge(outcome[p.pipelineStatus]()) })),
};
get("/api/connectors/github/blocks/:block", ({ block }, { scope, limit }) => BLOCKS[block] && {
  items: BLOCKS[block]().filter(item => !scope || item.project.toLowerCase().includes(String(scope).toLowerCase())).slice(0, Number(limit) || 10).map(({ project: _, ...item }) => ({ url: null, ...item })),
  updatedAt: state.syncedAt, emptyMessage: L("No hay nada por aquí", "Nothing here"),
});
get("/api/containers", () => { const containers = fixtures.containers(); return { containers, running: containers.filter(entry => entry.state === "running").length }; });
get("/api/containers/inspect", (_, { id }) => { const found = fixtures.containers().find(entry => entry.id === id); return found && { inspect: fixtures.inspect(found) }; });
get("/api/containers/logs", (_, { id }) => { const found = fixtures.containers().find(entry => entry.id === id); return found && { logs: fixtures.logs(found) }; });

// ── What a visitor can change in the sample connections ──
app.post("/api/connectors/github/sync", (req, res) => { state.syncedAt = new Date().toISOString(); res.json({ ok: true, syncedAt: state.syncedAt, projectCount: fixtures.projects().length }); });
for (const path of ["/api/connectors/portainer/sync", "/api/containers/collect"]) app.post(path, (req, res) => { state.collectedAt = Date.now(); res.json({ ok: true }); });
app.put(`${project}/settings`, (req, res) => {
  const settings = { visible: req.body.visible !== false, pinned: req.body.pinned === true };
  state.settings.set(req.params.project, settings);
  res.json({ ok: true, settings });
});
app.post("/api/connectors/github/actions/approve-pull-request", (req, res) => {
  const pull = fixtures.pullRequests().find(entry => entry.projectId === req.body.project && entry.number === req.body.number);
  if (!pull) throw AppError.notFound("not-found");
  state.approved.add(pull.id);
  res.json({ ok: true, result: { state: "APPROVED", reviewer: "visitor" } });
});

// ── What the visitor finds ──
fixtures.seedWorkspace({ kvGet, kvSet, runWriteTool: assistantTools.runWriteTool });
approvalStore.request(fixtures.pendingApproval());
fixtures.pastSteps().forEach(([tool, summary], index) => {
  clock = Date.now() - (95 - index) * 60000;
  feed.record({ id: `sample-step-${index}`, session: "sample-session", client: L("Agente simulado", "Simulated agent"), tool, title: tool, phase: "done", summary }, "agent:demo");
});
clock = null;

window.addEventListener("hq:locale-changed", () => {
  for (const [key, value] of store) store.set(key, fixtures.translate(value));
  for (const row of approvals.values()) row.action_title = fixtures.translate(row.action_title);
  for (const name of ["custom-blocks", "module-pages", "dashboards", "connector-status"]) window.dispatchEvent(new CustomEvent(`hq:${name}-changed`));
});

// ── Every /api call stays in this page ──
const realFetch = window.fetch.bind(window);
window.__demoRefused = [];
window.fetch = async (input, init = {}) => {
  const request = typeof Request !== "undefined" && input instanceof Request ? input : null;
  const url = new URL(request ? request.url : input, location.href);
  if (url.origin !== location.origin || !url.pathname.startsWith("/api/")) return realFetch(input, init);
  const method = (init.method || request?.method || "GET").toUpperCase();
  const headers = Object.fromEntries(new Headers(init.headers || request?.headers || {}));
  const body = init.body ?? (request && method !== "GET" ? await request.text() : null);
  const response = await dispatch(method, url, headers, body, init.signal || request?.signal);
  if (response.status === 403) window.__demoRefused.push(`${method} ${url.pathname}`);
  return response;
};

const agent = createAgent({ hub, L, titles: () => (kvGet("dashboards")?.value || []).map(dashboard => dashboard.title) });
if (document.body) mountBar({ L, agent }); else document.addEventListener("DOMContentLoaded", () => mountBar({ L, agent }));
