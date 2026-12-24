// Agents → Terminal: a shell on this computer (core/services/local-terminal.js).
//
// Opening it, or getting back into it from a page that lost its key, asks for
// the approval password. So does closing it, because that stops the work going
// on inside, except from the page that has it open, which shows its key. Every
// route but the status needs a browser on this same computer.
const { WebSocketServer } = require("ws");
const { AppError } = require("../core/errors");

const TERMINAL_SOCKET_PATH = "/api/terminal/socket";
const HELLO_MS = 5000;
const LOOPBACK = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);
const LOCAL_NAMES = new Set(["localhost", "127.0.0.1", "[::1]"]);

function hostOf(value) {
  try { return new URL(value); } catch { return null; }
}

// The address alone is not proof: a reverse proxy on this computer also
// connects from it, and so does a page of another site whose domain was pointed
// at 127.0.0.1. The name the browser asked for tells those apart.
function isLocalRequest(req) {
  if (!LOOPBACK.has(req.socket?.remoteAddress)) return false;
  if (["forwarded", "x-forwarded-for", "x-forwarded-host", "x-real-ip"].some(name => req.headers[name])) return false;
  const host = hostOf(`http://${req.headers.host}`);
  if (!host || !LOCAL_NAMES.has(host.hostname)) return false;
  return !req.headers.origin || hostOf(req.headers.origin)?.host === host.host;
}

function registerLocalTerminalRoutes({ app, httpServer, requireAuth, localTerminal, humanApproval, auditActivity, sendAppError, suggestions = [] }) {
  for (const [name, dep] of Object.entries({ app, httpServer, requireAuth, localTerminal, humanApproval, auditActivity, sendAppError })) {
    if (!dep) throw new TypeError(`registerLocalTerminalRoutes requires ${name}`);
  }
  const human = humanApproval.requireHuman({ sendAppError });
  const refuse = (res, req, code, message) => sendAppError(res, new AppError(message, { code, status: 403 }), req);
  const reachable = (req, res, next) => {
    if (!localTerminal.isEnabled()) return refuse(res, req, "TERMINAL_DISABLED", "The terminal is turned off.");
    if (!isLocalRequest(req)) return refuse(res, req, "TERMINAL_NOT_LOCAL", "The terminal only opens from the computer Lintaya runs on.");
    next();
  };
  const holderOrHuman = (req, res, next) => (!req.get("X-Actor") && localTerminal.holds(req.params.id, req.get("X-Terminal-Key")) ? next() : human(req, res, next));
  const audit = action => auditActivity({ provider: "terminal", action });
  const answerWith = handler => (req, res) => {
    try { handler(req, res); } catch (err) { sendAppError(res, err, req); }
  };

  app.get("/api/terminal", requireAuth, answerWith((req, res) => {
    const enabled = localTerminal.isEnabled();
    const local = isLocalRequest(req);
    const usable = enabled && local && !req.get("X-Actor");
    res.json({
      enabled, local, available: localTerminal.isAvailable(),
      ...(usable ? { session: localTerminal.current(), folders: [...new Set([localTerminal.home, ...suggestions])] } : {}),
    });
  }));
  app.post("/api/terminal/session", requireAuth, reachable, human, audit("Abrir terminal"), answerWith((req, res) => {
    res.status(201).json({ ok: true, session: localTerminal.open({ cwd: req.body?.cwd }) });
  }));
  app.post("/api/terminal/session/:id/attach", requireAuth, reachable, human, audit("Volver a la terminal"), answerWith((req, res) => {
    res.json({ ok: true, session: localTerminal.attach(req.params.id) });
  }));
  app.delete("/api/terminal/session/:id", requireAuth, reachable, holderOrHuman, audit("Cerrar terminal"), answerWith((req, res) => {
    localTerminal.close(req.params.id);
    res.json({ ok: true });
  }));

  // The key travels in the first message, not in the address, where it would
  // end up in histories and logs.
  const sockets = new WebSocketServer({ noServer: true, maxPayload: 1024 * 1024 });
  httpServer.on("upgrade", (req, socket, head) => {
    if (hostOf(`http://localhost${req.url}`)?.pathname !== TERMINAL_SOCKET_PATH) return; // routes/ssh.js answers for the rest
    if (!localTerminal.isEnabled() || !req.headers.origin || !isLocalRequest(req)) return socket.destroy();
    sockets.handleUpgrade(req, socket, head, ws => {
      const timer = setTimeout(() => ws.terminate(), HELLO_MS);
      ws.on("error", () => ws.terminate());
      ws.once("close", () => clearTimeout(timer));
      ws.once("message", raw => {
        clearTimeout(timer);
        let hello = null;
        try { hello = JSON.parse(raw); } catch { /* refused below */ }
        if (localTerminal.connect(ws, hello || {})) return;
        ws.send(JSON.stringify({ type: "refused" }));
        ws.close();
      });
    });
  });
  return { sockets };
}

module.exports = { registerLocalTerminalRoutes, isLocalRequest, TERMINAL_SOCKET_PATH };
