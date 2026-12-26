const { stripVTControlCharacters } = require("node:util");
const { withOpenHerdr, known, states } = require("./client");

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const validId = id => typeof id === "string" && uuid.test(id);
const positive = n => Number.isSafeInteger(n) && n > 0;
const validTurn = n => Number.isSafeInteger(n) && n >= 0;
// When an agent exits, Herdr keeps the last status it reported, whatever runs next.
// So the program in front must be the agent itself, or a runtime started on its script.
const runtime = /^(?:node|bun|deno|python[\d.]*)$/;
function inFront({ foreground, status }) {
  const base = value => typeof value === "string" ? value.toLowerCase().split(/[\\/]/).pop().replace(/\.exe$/, "") : "";
  const agent = base(status.app).replace(/-(?:code|cli)$|cli$/, "");
  const front = base(foreground?.name);
  if (front === agent || front.startsWith(agent + "-") || front === agent + "cli") return true;
  const args = Array.isArray(foreground?.argv) ? foreground.argv : [];
  const script = args.slice(1).find(arg => typeof arg === "string" && !arg.startsWith("-"));
  if (!runtime.test(front) || !script) return false;
  // The npm link (bin/codex) or the package itself, never a folder with a similar name.
  const parts = script.toLowerCase().split(/[\\/]/), at = parts.lastIndexOf("node_modules") + 1;
  const pack = at && parts[parts[at].startsWith("@") ? at + 1 : at];
  return parts.at(-1) === agent || [agent, agent + "-code", agent + "-cli"].includes(pack);
}
const statusOf = value => states.has(value) ? value : "unknown";
const problem = (code, status = 409) => ({ status, body: { code, error: code } });
const changed = () => problem("HERDR_AGENT_CHANGED");
const ok = body => ({ status: 200, body });
const invalid = () => problem("HERDR_INVALID_INPUT", 400);

function execute(hc, args, timeout) {
  return new Promise(resolve => {
    hc(args, (err, stdout, stderr) => {
      let data, kind;
      try {
        if (err) kind = JSON.parse(stderr).error.kind;
        else data = JSON.parse(stdout);
      } catch { /* Unknown delivery must not trigger a retry. */ }
      resolve({ data, kind, exit: err?.code });
    }, timeout);
  });
}

function delivery({ data, kind, exit }, before) {
  // The turn before the send: comparing with it shows any later progress.
  const refused = exit === 9 || kind === "blocked" ? "blocked"
    : exit === 10 || kind === "status_mismatch" ? "status_mismatch"
    : ["ENOENT", "EACCES", "EPERM"].includes(exit) ? "unavailable" : null;
  return ok({
    result: refused ? "refused" : data?.started === true ? "started" : "unconfirmed",
    reason: refused, turn: before.turn,
    status: statusOf(data?.status ?? before.status),
  });
}

function registerControl({ app, base, requireAuth, control, canControl, execFile, guardAsyncRoute }) {
  const busy = new Set();
  const requests = new Map();
  const path = base + "/agents/:address";
  const reachable = (req, res, next) => {
    res.set("Cache-Control", "no-store");
    if (!canControl()) return res.status(403).json({ code: "HERDR_DISABLED" });
    if (!control.isLocalRequest(req)) return res.status(403).json({ code: "HERDR_LOCAL_ONLY" });
    next();
  };

  // Only what reached the terminal counts: a refusal leaves the earlier text where it was.
  const lastTyped = address => [...requests.values()].findLast(item => item.address === address && item.typed);

  async function perform(address, action, body, entry, prior) {
    const { hc, error } = await new Promise(resolve => withOpenHerdr({ run: execFile },
      hc => resolve({ hc }), error => resolve({ error })));
    if (error) return problem(error, 503);
    const { data: agent, kind: missing } = await execute(hc, ["get", address, "--json"]);
    if (!agent && missing !== "not_found") return problem("herdr.timeout", 503);
    if (agent?.state === "live" && !agent.status) return problem("HERDR_STARTING");
    if (agent?.address !== address || agent.state !== "live" || !positive(agent.created_ms)
      || typeof agent.status?.app !== "string" || !known.test(agent.status.app) || !validTurn(agent.turn)
      || (body.createdMs !== undefined && body.createdMs !== agent.created_ms)) return changed();
    let status = statusOf(agent.status.state);
    if (["idle", "done"].includes(status) && !inFront(agent)) status = "exited";
    const kind = ["permission", "question", "auth"].includes(agent.status.kind) ? agent.status.kind : null;
    const state = { createdMs: agent.created_ms, turn: agent.turn, status, kind };
    const last = lastTyped(address);
    const doubt = last?.unconfirmed && last.createdMs === state.createdMs ? last : null;
    const waiting = doubt?.turn === state.turn ? doubt : null;
    if (action === "state") {
      return ok({ ...state, client: agent.status.app, name: typeof agent.name === "string" ? agent.name : "",
        late: doubt && !waiting ? doubt.id : null, busy: busy.has(address), unconfirmed: waiting && { sendId: waiting.action === "send" ? waiting.id : null } });
    }
    if (!canControl()) return problem("HERDR_DISABLED", 403);
    if (action === "screen") {
      const { data } = await execute(hc, ["read", "--json", "--lines", "200", address]);
      if (typeof data?.text !== "string") return problem("herdr.invalid", 502);
      const text = stripVTControlCharacters(data.text).replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, "");
      return ok({ text: text.slice(-40000) });
    }
    if (action === "interrupt") {
      if (status !== "working") return problem("HERDR_NOT_WORKING");
      const { data } = await execute(hc, ["interrupt", "--json", "--timeout", "5", address], 8000);
      if (typeof data?.outcome !== "string" || !/^[a-z_-]{1,40}$/i.test(data.outcome)) return problem("herdr.invalid", 502);
      return ok({ outcome: data.outcome });
    }
    if (action === "submit" && (prior.createdMs !== state.createdMs || prior.turn !== state.turn)) return changed();
    if (status !== "idle" && status !== "done") {
      return { status: 409, body: { result: "refused", reason: status === "blocked" ? "blocked" : "status_mismatch",
        turn: state.turn, status } };
    }
    // The earlier text may still be in the agent's box: a new one would join it.
    if (action === "send" && waiting && body.boxEmpty !== true) return problem("HERDR_UNCONFIRMED");
    const args = ["send", ...(status === "idle" ? ["--if", "idle"] : []), "--json", address, "--",
      action === "submit" ? "" : body.text.trim()];
    entry.turn = state.turn;
    return delivery(await execute(hc, args, 75000), state);
  }

  function dispatch(address, action, body) {
    if (!/^t[1-9][0-9a-z]{0,6}$/.test(address)) return invalid();
    if (action === "state" || action === "screen") return perform(address, action, body);
    if (!positive(body.createdMs)) return invalid();
    const sending = action !== "interrupt";
    if (sending && !validId(body.requestId)) return invalid();
    if (action === "send" && (typeof body.text !== "string" || /[\p{Cc}\u2028\u2029]/u.test(body.text)
      || !body.text.trim() || [...body.text.trim()].length > 2000)) return invalid();
    if (action === "submit" && !validId(body.sendId)) return invalid();
    const key = sending && body.requestId.toLowerCase();
    const existing = sending && requests.get(key);
    if (existing) {
      if (existing.address !== address || existing.action !== action || existing.createdMs !== body.createdMs) return invalid();
      return existing.promise;
    }
    if (busy.has(address)) return problem("HERDR_BUSY");
    const history = [...requests.values()];
    const prior = lastTyped(address);
    if (action === "submit" && (!prior || prior.id !== body.sendId.toLowerCase() || prior.action !== "send"
      || !prior.unconfirmed)) return problem("HERDR_SUBMIT_INVALID");
    if (sending && requests.size >= 100) {
      const oldest = history.find(item => item.finished && item !== lastTyped(item.address));
      if (!oldest) return problem("HERDR_BUSY");
      requests.delete(oldest.id);
    }
    busy.add(address);
    const entry = { id: key, address, action, createdMs: body.createdMs };
    entry.promise = perform(address, action, body, entry, prior)
      .catch(() => problem("herdr.invalid", 502))
      .then(response => {
        entry.typed = entry.turn !== undefined && response.body.result !== "refused";
        entry.unconfirmed = entry.typed && response.body.result !== "started";
        control.record(address, action, response.body.result || response.body.code || response.body.outcome);
        return response;
      }).finally(() => { entry.finished = true; busy.delete(address); });
    if (sending) requests.set(key, entry);
    return entry.promise;
  }

  for (const action of ["state", "screen", "send", "submit", "interrupt"]) {
    const method = ["state", "screen"].includes(action) ? "get" : "post";
    app[method](path + (action === "state" ? "" : "/" + action), requireAuth, reachable, control.requireHuman,
      guardAsyncRoute(async (req, res) => {
        const body = method === "post" ? req.body || {}
          : req.query?.createdMs === undefined ? {} : { createdMs: Number(req.query.createdMs) };
        const response = await dispatch(req.params.address, action, body);
        res.status(response.status).json(response.body);
      }));
  }
}

module.exports = { registerControl };
