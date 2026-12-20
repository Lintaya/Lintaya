// Screen control — lets an external agent (MCP today) open a view or reload the
// lists in a Lintaya tab the person is looking at.
//
// A visible tab keeps GET /api/screen/events open (Server-Sent Events) and
// reports the views it can open; a hidden tab closes its stream, so "connected"
// means "someone can see it". Commands go to one tab only, the one that was
// focused last, and that tab answers what it did: the agent is told "asked" or
// "no-answer" instead of a success nobody saw.
//
// The commands are a closed list that only navigates and re-reads data. There
// is no way here to click, type, approve or read what a view shows. State lives
// in memory: it describes open tabs, which do not outlive the process either.
const { randomUUID } = require("node:crypto");
const { AppError } = require("../core/errors");

const MAX_VIEWS = 500;
const ACK_TIMEOUT_MS = 4000;
const HEARTBEAT_MS = 25000;
const REFRESH_SCOPES = ["all", "boards", "dashboards", "connectors", "tags"];
const OUTCOMES = new Set(["applied", "asked", "unavailable"]);

const text = (value, max) => (typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "");

function cleanViews(views) {
  if (!Array.isArray(views)) throw AppError.badRequest("views-must-be-a-list");
  const seen = new Set();
  const out = [];
  for (const view of views.slice(0, MAX_VIEWS)) {
    const id = text(view?.id, 160);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push({ id, title: text(view.title, 160) || id, type: text(view.type, 32) || "module" });
  }
  return out;
}

function createScreenHub({ ackTimeoutMs = ACK_TIMEOUT_MS } = {}) {
  const screens = new Map(); // id -> { id, send, views, focus }
  const pending = new Map(); // command id -> { screenId, settle }
  let focusSeq = 0;

  function connect(send) {
    const screen = { id: randomUUID(), send, views: null, focus: ++focusSeq };
    screens.set(screen.id, screen);
    send("hello", { screenId: screen.id });
    return () => {
      screens.delete(screen.id);
      for (const command of [...pending.values()]) {
        if (command.screenId === screen.id) command.settle("no-answer");
      }
    };
  }

  function report(screenId, { views, focused }) {
    const screen = screens.get(screenId);
    if (!screen) throw AppError.notFound("screen-not-connected");
    if (views !== undefined) screen.views = cleanViews(views);
    if (focused === true) screen.focus = ++focusSeq;
  }

  // A tab that has not reported its views yet is still loading.
  function target() {
    return [...screens.values()].filter(screen => screen.views).sort((a, b) => b.focus - a.focus)[0] || null;
  }

  function command(input) {
    const type = text(input?.type, 16);
    let payload;
    if (type === "show") {
      const view = text(input.view, 160);
      if (!view) throw AppError.badRequest("view-required");
      payload = { type, view };
    } else if (type === "refresh") {
      const scope = input.scope === undefined ? "all" : input.scope;
      if (!REFRESH_SCOPES.includes(scope)) throw AppError.badRequest(`scope must be one of: ${REFRESH_SCOPES.join(", ")}`);
      payload = { type, scope };
    } else {
      throw AppError.badRequest("unknown-screen-command");
    }

    const screen = target();
    if (!screen) {
      throw AppError.conflict("No Lintaya screen is available: no tab is visible, or screen control is turned off in Settings → Navigation.");
    }
    if (payload.type === "show") {
      const view = screen.views.find(entry => entry.id === payload.view);
      if (!view) throw AppError.notFound(`Unknown view "${payload.view}". List the views this screen can open; if it was just created, refresh the screen first.`);
    }

    const id = randomUUID();
    return new Promise(resolve => {
      const settle = status => {
        clearTimeout(timer);
        pending.delete(id);
        resolve({ ...payload, status });
      };
      const timer = setTimeout(() => settle("no-answer"), ackTimeoutMs);
      pending.set(id, { screenId: screen.id, settle });
      screen.send("command", { id, ...payload });
    });
  }

  function acknowledge(commandId, { screenId, status }) {
    if (!OUTCOMES.has(status)) throw AppError.badRequest("invalid-status");
    const entry = pending.get(commandId);
    if (!entry || entry.screenId !== screenId) throw AppError.notFound("command-not-pending");
    entry.settle(status);
  }

  function describe() {
    const screen = target();
    return { connected: Boolean(screen), screens: screens.size, views: screen ? screen.views : [] };
  }

  return { connect, report, command, acknowledge, describe };
}

function registerScreenRoutes({ app, requireAuth, sendAppError, hub = createScreenHub() }) {
  for (const [name, dep] of Object.entries({ app, requireAuth, sendAppError })) {
    if (!dep) throw new TypeError(`registerScreenRoutes requires ${name}`);
  }

  app.get("/api/screen", requireAuth, (req, res) => {
    res.json(hub.describe());
  });

  app.get("/api/screen/events", requireAuth, (req, res) => {
    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-store");
    // Asks nginx-style reverse proxies not to hold the events back.
    res.setHeader("X-Accel-Buffering", "no");
    res.flushHeaders();
    const disconnect = hub.connect((event, data) => {
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    });
    const heartbeat = setInterval(() => res.write(": ping\n\n"), HEARTBEAT_MS);
    heartbeat.unref();
    res.on("close", () => {
      clearInterval(heartbeat);
      disconnect();
    });
  });

  app.post("/api/screen/state", requireAuth, (req, res) => {
    try {
      hub.report(text(req.body?.screenId, 64), req.body || {});
      res.json({ ok: true });
    } catch (err) { sendAppError(res, err, req); }
  });

  app.post("/api/screen/commands", requireAuth, async (req, res) => {
    try {
      // Commands come from agents; the person navigates with the app itself.
      if (!text(req.get("X-Actor"), 64)) throw AppError.badRequest("x-actor-required");
      res.json(await hub.command(req.body || {}));
    } catch (err) { sendAppError(res, err, req); }
  });

  app.post("/api/screen/commands/:id/ack", requireAuth, (req, res) => {
    try {
      hub.acknowledge(req.params.id, req.body || {});
      res.json({ ok: true });
    } catch (err) { sendAppError(res, err, req); }
  });

  return hub;
}

module.exports = { createScreenHub, registerScreenRoutes, REFRESH_SCOPES };
