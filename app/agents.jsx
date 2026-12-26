// Agentes — qué agentes externos trabajan en esta Lintaya por MCP.
//
// El aviso flotante de app/agent-activity.jsx muestra una sola sesión, la que
// se movió última, y solo durante diez minutos. Sirve para enterarse mientras
// pasa, pero no para preguntarse "¿quién ha estado aquí?": un agente que paró
// hace un cuarto de hora ya no aparece en ningún sitio de la interfaz.
//
// Esta pantalla muestra TODAS las sesiones del feed, sin corte por tiempo, la
// más reciente arriba. Lee el mismo GET /api/agent-activity y reutiliza los
// ayudantes del aviso (window.AgentStepHelpers) para que las dos superficies no
// puedan describir un mismo paso de formas distintas.
//
// Lo que esta pantalla NO es, y conviene no prometerlo: una lista de conexiones.
// El MCP de Lintaya es stdio (server/mcp-server.js), así que cada cliente lanza
// su propio proceso hijo y no existe una conexión que consultar. Lo que se ve
// aquí es actividad declarada: un agente que se conecta y no llama a ninguna
// herramienta no aparece, porque no hay nada que lo delate.
(function () {
  const { useState, useEffect } = React;
  const at = (key, fallback, vars) => window.I18N?.t(key, fallback, vars) || fallback || key;

  // El feed vive en memoria en el servidor y se pierde al reiniciar: es una
  // vista en vivo, no un registro. Lo auditado son las escrituras, en Logs.
  const H = () => window.AgentStepHelpers || {};

  const fmtTime = (ms) => new Date(ms).toLocaleTimeString(window.I18N?.getLocale?.(), { hour: "2-digit", minute: "2-digit" });
  const fmtDate = (ms) => new Date(ms).toLocaleString(window.I18N?.getLocale?.());

  // "hace 4 min" dice más que una hora absoluta cuando lo que importa es si
  // sigue vivo. Por encima de un día, la fecha vuelve a ser más clara.
  function since(ms) {
    const mins = Math.floor((Date.now() - ms) / 60000);
    if (mins < 1) return at("agents.justNow", "just now");
    if (mins < 60) return at("agents.minutesAgo", "{count} min ago", { count: mins });
    const hours = Math.floor(mins / 60);
    if (hours < 24) return at("agents.hoursAgo", "{count} h ago", { count: hours });
    return fmtDate(ms);
  }

  // Un paso por sesión no basta: la sesión es la unidad que el usuario
  // reconoce ("Claude Code, hace un rato"), así que se agrupa por ella.
  function groupBySession(steps) {
    const sessions = new Map();
    for (const step of steps) {
      const key = step.session || step.id;
      if (!sessions.has(key)) {
        sessions.set(key, { session: key, client: step.client, actor: step.actor, steps: [], startedAt: step.startedAt, updatedAt: step.updatedAt });
      }
      const group = sessions.get(key);
      group.steps.push(step);
      group.startedAt = Math.min(group.startedAt, step.startedAt);
      group.updatedAt = Math.max(group.updatedAt, step.updatedAt);
      // El cliente puede faltar en algún paso; basta con que lo diga uno.
      if (!group.client && step.client) group.client = step.client;
    }
    return [...sessions.values()].sort((a, b) => b.updatedAt - a.updatedAt);
  }

  // También la usa el menú (app/app.jsx).
  function BetaTag() {
    return <span title={at("agents.betaHint", "Still being tested: it may change or fail.")} style={{ flexShrink: 0, fontSize: 10, fontWeight: 600, lineHeight: "16px", padding: "0 6px", borderRadius: 999, background: "color-mix(in srgb, var(--accent) 16%, var(--surface))", color: "var(--fg)" }}>{at("agents.beta", "Beta")}</span>;
  }
  window.BetaTag = BetaTag;

  // Tres cosas bajo el mismo techo: lo que los agentes han hecho, lo que tú les
  // pides (app/assignments.jsx) y una terminal para usarlos a mano
  // (app/terminal.jsx). La demo solo tiene la primera.
  function AgentsView() {
    window.I18N?.useLocale?.();
    const [tab, setTab] = useState("activity");
    const tabs = [["activity", at("agents.tab.activity", "Activity"), ActivityView], ["assignments", at("agents.tab.assignments", "Assignments"), window.AssignmentsPanel],
      ["terminal", at("agents.tab.terminal", "Terminal"), window.AgentTerminalPanel]].filter(([id, , View]) => View && !window.LINTAYA_DEMO?.hidden.includes(id));
    if (tabs.length === 1) return <ActivityView />;
    const Current = tabs.find(([id]) => id === tab)[2];
    const onKey = event => {
      if (!["ArrowLeft", "ArrowRight"].includes(event.key)) return;
      event.preventDefault();
      const step = event.key === "ArrowRight" ? 1 : -1;
      const next = tabs[(tabs.findIndex(([id]) => id === tab) + step + tabs.length) % tabs.length][0];
      setTab(next);
      document.getElementById(`agents-tab-${next}`)?.focus();
    };
    return (
      <div>
        <div style={{ padding: "14px 20px 0", maxWidth: 1480, margin: "0 auto", boxSizing: "border-box" }}>
          <div role="tablist" aria-label={at("agents.title", "Agents")} onKeyDown={onKey} style={{ display: "flex", alignItems: "center", gap: 4, borderBottom: "1px solid var(--border)" }}>
            {tabs.map(([id, label]) => (
              <button key={id} id={`agents-tab-${id}`} type="button" role="tab" aria-selected={tab === id} aria-controls="agents-tabpanel" tabIndex={tab === id ? 0 : -1} onClick={() => setTab(id)}
                style={{ padding: "8px 12px", marginBottom: -1, border: 0, borderBottom: `2px solid ${tab === id ? "var(--accent)" : "transparent"}`, background: "transparent", color: tab === id ? "var(--fg)" : "var(--muted-fg)", font: "inherit", fontSize: 13, fontWeight: tab === id ? 600 : 500, cursor: "pointer" }}>{label}</button>
            ))}
            <span role="presentation" style={{ marginLeft: "auto" }}><BetaTag /></span>
          </div>
        </div>
        <div id="agents-tabpanel" role="tabpanel" aria-labelledby={`agents-tab-${tab}`}>
          <Current />
        </div>
      </div>
    );
  }

  function ActivityView() {
    window.I18N?.useLocale?.();
    const [feed, setFeed] = useState({ seq: 0, steps: [] });
    const [error, setError] = useState(null);
    const [loaded, setLoaded] = useState(false);
    const [open, setOpen] = useState({});

    useEffect(() => {
      let cancelled = false;
      let timer = null;
      const load = async () => {
        if (!document.hidden) {
          try {
            const data = await window.HQ_API.request("/api/agent-activity");
            if (!cancelled && data && Array.isArray(data.steps)) { setFeed(data); setError(null); }
          } catch (err) {
            if (!cancelled) setError(err?.message || String(err));
          }
          if (!cancelled) setLoaded(true);
        }
        if (cancelled) return;
        // Rápido mientras alguien trabaja, lento el resto del tiempo: la
        // pantalla puede quedarse abierta en un monitor sin castigar al server.
        const busy = feed.steps.some(H().isActive || (() => false));
        timer = window.setTimeout(load, busy ? (H().FAST_POLL_MS || 1500) : (H().SLOW_POLL_MS || 6000));
      };
      load();
      return () => { cancelled = true; window.clearTimeout(timer); };
    }, []); // eslint-disable-line react-hooks/exhaustive-deps

    const sessions = groupBySession(feed.steps);
    const isActive = H().isActive || (() => false);
    const working = sessions.filter(s => s.steps.some(isActive)).length;

    return (
      <div style={{ padding: 20, maxWidth: 1480, margin: "0 auto" }}>
        <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", marginBottom: 16, gap: 12, flexWrap: "wrap" }}>
          <div>
            <h1 style={{ fontSize: 22, fontWeight: 600, margin: 0, letterSpacing: -0.2 }}>{at("agents.title", "Agents")}</h1>
            <p style={{ margin: "4px 0 0", color: "var(--muted-fg)", fontSize: 13 }}>
              {/* Una clave por número: "1 sesiones" se lee mal en ambos
                  idiomas, y el proyecto ya resuelve así los pasos. */}
              {sessions.length === 0
                ? at("agents.subtitleEmpty", "No agent has reported work yet")
                : sessions.length === 1
                  ? at("agents.subtitleOne", "1 session · {working} working now", { working })
                  : at("agents.subtitle", "{sessions} sessions · {working} working now", { sessions: sessions.length, working })}
            </p>
          </div>
        </div>

        {!window.LINTAYA_DEMO && window.HerdrAgents && <window.HerdrAgents />}
        {error && <div role="alert" style={alertStyle}>{at("agents.loadFailed", "Could not read agent activity.")} {error}</div>}

        {loaded && sessions.length === 0 && !error && <EmptyState />}

        {sessions.map(group => (
          <SessionCard key={group.session} group={group}
            expanded={open[group.session] !== false}
            onToggle={() => setOpen(o => ({ ...o, [group.session]: o[group.session] === false }))} />
        ))}

        {sessions.length > 0 && (
          <p style={{ color: "var(--muted-fg)", fontSize: 11.5, marginTop: 16 }}>
            {at("agents.liveOnly", "This is a live view held in memory: it is cleared when the server restarts, and keeps the most recent steps only. Writes are recorded in Logs.")}
          </p>
        )}
        <style>{"@keyframes agentsSpin{to{transform:rotate(360deg)}}@keyframes agentsPulse{0%{transform:scale(.6);opacity:.7}100%{transform:scale(1.6);opacity:0}}"}</style>
      </div>
    );
  }

  const alertStyle = {
    padding: "10px 12px", borderRadius: 8, marginBottom: 12, fontSize: 12.5,
    background: "color-mix(in srgb, var(--err) 8%, var(--surface))", color: "var(--err)",
    border: "1px solid color-mix(in srgb, var(--err) 25%, var(--border))",
  };

  // El estado vacío es el caso normal al abrir por primera vez, así que explica
  // qué hace falta en lugar de limitarse a decir que no hay nada.
  function EmptyState() {
    return (
      <div style={{ background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 10, padding: 20 }}>
        <p style={{ margin: 0, fontSize: 13.5, fontWeight: 600 }}>{at("agents.emptyTitle", "Nothing to show yet")}</p>
        <p style={{ margin: "6px 0 0", color: "var(--muted-fg)", fontSize: 12.5, maxWidth: 620 }}>
          {at("agents.emptyBody", "An agent appears here once it calls a Lintaya tool over MCP. Point your agent at server/mcp-server.js with LINTAYA_TOKEN set, then ask it to do something in Lintaya.")}
        </p>
        <p style={{ margin: "10px 0 0", color: "var(--muted-fg)", fontSize: 12.5, maxWidth: 620 }}>
          {at("agents.emptyStdio", "Connecting alone is not enough to show up: MCP runs over stdio, so there is no connection to list — only the work an agent reports.")}
        </p>
      </div>
    );
  }

  function SessionCard({ group, expanded, onToggle }) {
    const isActive = H().isActive || (() => false);
    const active = group.steps.some(isActive);
    const info = window.agentInfo?.(group.client);
    const name = window.agentName?.(group.client) || group.client || at("agents.unknownClient", "Unknown agent");
    const tint = info?.color || "#64748b";
    const count = group.steps.length;

    return (
      <section style={{ background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 10, marginBottom: 10, overflow: "hidden" }}>
        <header style={{ display: "flex", alignItems: "center", gap: 10, padding: "11px 14px" }}>
          <span aria-hidden="true" style={{ position: "relative", width: 10, height: 10, flexShrink: 0 }}>
            <span style={{ position: "absolute", inset: 0, borderRadius: 999, background: active ? tint : "#94a3b8" }} />
            {active && <span style={{ position: "absolute", inset: -3, borderRadius: 999, border: `2px solid ${tint}`, opacity: 0.5, animation: "agentsPulse 1.4s ease-out infinite" }} />}
          </span>
          <div style={{ minWidth: 0, flex: 1 }}>
            <div style={{ display: "flex", alignItems: "baseline", gap: 8, flexWrap: "wrap" }}>
              <strong style={{ fontSize: 13.5 }}>{name}</strong>
              {/* El nombre crudo del cliente, cuando el registro de agentes no
                  lo reconoce y lo mostrado es ya el crudo, sobraría repetirlo. */}
              {name !== group.client && group.client && (
                <code style={{ fontSize: 11, color: "var(--muted-fg)" }}>{group.client}</code>
              )}
              <span style={{ fontSize: 11, color: "var(--muted-fg)" }}>
                {active ? at("agents.working", "working") : at("agents.idle", "idle")}
                {" \u00b7 "}{since(group.updatedAt)}
                {" \u00b7 "}{count === 1 ? at("agent.oneStep", "1 step") : at("agent.steps", "{count} steps", { count })}
              </span>
            </div>
            <div style={{ fontSize: 11, color: "var(--muted-fg)", marginTop: 2 }}>
              {at("agents.sessionLabel", "Session {id}", { id: String(group.session).slice(0, 8) })}
              {" \u00b7 "}{at("agents.startedAt", "started {time}", { time: fmtTime(group.startedAt) })}
            </div>
          </div>
          <button type="button" onClick={onToggle} aria-expanded={expanded}
            aria-label={at("agents.toggleFor", "Steps of {name}", { name })}
            style={{ width: 28, height: 28, border: 0, borderRadius: 6, background: "transparent", color: "var(--muted-fg)", cursor: "pointer", fontSize: 14, lineHeight: 1 }}>
            {expanded ? "\u25b4" : "\u25be"}
          </button>
        </header>
        {expanded && (
          <ol style={{ listStyle: "none", margin: 0, padding: "0 0 8px", borderTop: "1px solid var(--border)" }}>
            {group.steps.map(step => <StepRow key={step.id} step={step} />)}
          </ol>
        )}
      </section>
    );
  }

  function StepRow({ step }) {
    const helpers = H();
    const m = helpers.marker ? helpers.marker(step) : { color: "#94a3b8", glyph: "\u2022" };
    const title = helpers.stepTitle ? helpers.stepTitle(step) : (step.title || step.tool);
    const detail = helpers.stepDetail ? helpers.stepDetail(step) : "";
    return (
      <li style={{ display: "flex", gap: 10, padding: "8px 14px", alignItems: "flex-start" }}>
        <span aria-hidden="true" style={{
          width: 18, height: 18, borderRadius: 999, flexShrink: 0, marginTop: 1,
          display: "grid", placeItems: "center", fontSize: 11, fontWeight: 700, color: "white",
          background: m.spin ? "transparent" : m.color,
          border: m.spin ? `2px solid ${m.color}` : 0, borderTopColor: m.spin ? "transparent" : undefined,
          boxSizing: "border-box", animation: m.spin ? "agentsSpin .8s linear infinite" : undefined,
        }}>{m.glyph}</span>
        <div style={{ minWidth: 0, flex: 1 }}>
          <div style={{ fontWeight: 600, fontSize: 12.5 }}>{title}</div>
          <div style={{ color: step.phase === "error" ? "#b91c1c" : "var(--muted-fg)", fontSize: 11.5, marginTop: 1, overflowWrap: "anywhere" }}>{detail}</div>
        </div>
        <time dateTime={new Date(step.updatedAt).toISOString()} style={{ flexShrink: 0, fontSize: 11, color: "var(--muted-fg)", marginTop: 2 }}>
          {fmtTime(step.updatedAt)}
        </time>
      </li>
    );
  }

  window.AgentsView = AgentsView;
})();
