// "Agent at work" — the steps an external agent (Claude Code, Codex... over
// MCP) is taking in Lintaya, shown live beside the agent's own transcript.
// Reads GET /api/agent-activity (server/routes/agent-activity.js): each step has
// a title, a phase and a one-line summary; a step that filed a proposal also
// carries the approval's live status, so "waiting for you → approved and done"
// shows up here without the agent reporting it.
(function () {
  const { useState, useEffect, useRef } = React;
  const at = (key, fallback, vars) => window.I18N?.t(key, fallback, vars) || fallback || key;

  const RECENT_MS = 10 * 60 * 1000;   // a session older than this is not "live"
  const FAST_POLL_MS = 1500;          // while the agent is working
  const SLOW_POLL_MS = 6000;          // otherwise

  const clientLabel = (name) => window.agentName?.(name) || name || at("agent.titleIdle", "Agent activity");

  function stepTitle(step) {
    return at(`agent.tool.${step.tool}`, step.title || step.tool);
  }

  function stepDetail(step) {
    if (step.phase === "running") return at("agent.phase.running", "Running…");
    if (step.phase === "approval") {
      const status = step.approval?.status || "pending";
      const action = step.summary?.vars?.action;
      const state = at(`agent.approval.${status}`, status);
      return action ? `${action} · ${state}` : state;
    }
    const s = step.summary || {};
    if (s.key === "count") return s.vars?.count === 1 ? at("agent.summary.countOne", "1 result") : at("agent.summary.count", s.text, { count: s.vars?.count });
    if (s.key === "error") return at("agent.summary.error", s.text, { message: s.vars?.message || s.text });
    if (s.key === "noAssignment") return at("agent.summary.noAssignment", s.text);
    if (s.key === "screenAsked") return at("agent.summary.screenAsked", s.text);
    if (s.key === "approvalStatus") return at("agent.summary.approvalStatus", s.text, { status: at(`agent.approval.${s.vars?.status}`, s.vars?.status) });
    return s.text && s.key !== "done" ? s.text : at("agent.summary.done", "Done");
  }

  // Phase → marker colour and glyph. An approval step takes its colour from the
  // approval itself, so the person sees at a glance what still waits on them.
  function marker(step) {
    if (step.phase === "running") return { color: "var(--accent)", glyph: null, spin: true };
    if (step.phase === "error") return { color: "#dc2626", glyph: "!" };
    if (step.phase === "approval") {
      const status = step.approval?.status || "pending";
      if (status === "succeeded") return { color: "#16a34a", glyph: "✓" };
      if (status === "approved" || status === "executing") return { color: "var(--accent)", glyph: null, spin: true };
      if (status === "pending") return { color: "#d97706", glyph: "…" };
      return { color: "#dc2626", glyph: "×" };
    }
    return { color: "#16a34a", glyph: "✓" };
  }

  function isActive(step) {
    return step.phase === "running" || (step.phase === "approval" && ["pending", "approved", "executing"].includes(step.approval?.status || "pending"));
  }

  function AgentActivityPanel({ onOpenApprovals, isMobile }) {
    window.I18N?.useLocale?.();
    const [feed, setFeed] = useState({ seq: 0, steps: [] });
    const [collapsed, setCollapsed] = useState(false);
    const [hiddenAtSeq, setHiddenAtSeq] = useState(0);
    const listRef = useRef(null);
    const feedRef = useRef(feed);
    feedRef.current = feed;

    useEffect(() => {
      let cancelled = false;
      let timer = null;
      const load = async () => {
        if (!document.hidden) {
          try {
            const data = await window.HQ_API.request("/api/agent-activity");
            if (!cancelled && data && Array.isArray(data.steps)) setFeed(data);
          } catch {
            // Signed out or an older server without the feed: show nothing.
          }
        }
        if (cancelled) return;
        const latest = feedRef.current.steps[feedRef.current.steps.length - 1];
        const busy = latest && (Date.now() - latest.updatedAt < 2 * 60 * 1000 || feedRef.current.steps.some(isActive));
        timer = window.setTimeout(load, busy ? FAST_POLL_MS : SLOW_POLL_MS);
      };
      load();
      return () => { cancelled = true; window.clearTimeout(timer); };
    }, []);

    // Only the agent session that moved last, and only while it is recent.
    const latest = feed.steps[feed.steps.length - 1];
    const steps = latest ? feed.steps.filter(step => step.session === latest.session) : [];
    const active = steps.some(isActive);
    const recent = latest && (active || Date.now() - latest.updatedAt < RECENT_MS);

    // Keep the newest step in view as steps arrive.
    useEffect(() => {
      if (listRef.current) listRef.current.scrollTop = listRef.current.scrollHeight;
    }, [feed.seq, collapsed]);

    if (!recent || feed.seq <= hiddenAtSeq) return null;

    const waiting = steps.filter(step => step.phase === "approval" && (step.approval?.status || "pending") === "pending").length;
    const countLabel = steps.length === 1 ? at("agent.oneStep", "1 step") : at("agent.steps", "{count} steps", { count: steps.length });

    return (
      <section
        data-lintaya-surface="agent-activity"
        aria-label={at("agent.title", "Agent at work")}
        style={{
          position: "fixed", zIndex: 190,
          right: isMobile ? 12 : 20, bottom: isMobile ? 76 : 88,
          width: isMobile ? "calc(100vw - 24px)" : 340,
          background: "white", border: "1px solid var(--border)", borderRadius: 12,
          boxShadow: "0 18px 40px -18px rgba(15,23,42,.45)", overflow: "hidden",
          fontSize: 12.5, color: "var(--fg)",
        }}>
        <header style={{ display: "flex", alignItems: "center", gap: 9, padding: "10px 12px", borderBottom: collapsed ? 0 : "1px solid var(--border)" }}>
          <span aria-hidden="true" style={{ position: "relative", width: 9, height: 9, flexShrink: 0 }}>
            <span style={{ position: "absolute", inset: 0, borderRadius: 999, background: active ? "var(--accent)" : "#94a3b8" }} />
            {active && <span style={{ position: "absolute", inset: -3, borderRadius: 999, border: "2px solid var(--accent)", opacity: 0.5, animation: "agentPulse 1.4s ease-out infinite" }} />}
          </span>
          <div style={{ minWidth: 0, flex: 1 }}>
            <strong style={{ display: "block", fontSize: 13 }}>{active ? at("agent.title", "Agent at work") : at("agent.titleIdle", "Agent activity")}</strong>
            <span style={{ display: "block", color: "var(--muted-fg)", fontSize: 11 }}>{clientLabel(latest.client)} · {at("agent.via", "via MCP")} · {countLabel}</span>
          </div>
          <button type="button" onClick={() => setCollapsed(c => !c)} aria-expanded={!collapsed}
            title={collapsed ? at("agent.expand", "Show steps") : at("agent.collapse", "Collapse")}
            style={{ width: 26, height: 26, border: 0, borderRadius: 6, background: "transparent", color: "var(--muted-fg)", cursor: "pointer", fontSize: 14, lineHeight: 1 }}>
            {collapsed ? "▴" : "▾"}
          </button>
          <button type="button" onClick={() => setHiddenAtSeq(feed.seq)} aria-label={at("agent.close", "Hide until the next activity")} title={at("agent.close", "Hide until the next activity")}
            style={{ width: 26, height: 26, border: 0, borderRadius: 6, background: "transparent", color: "var(--muted-fg)", cursor: "pointer", fontSize: 18, lineHeight: 1 }}>
            ×
          </button>
        </header>
        {!collapsed && (
          <ol ref={listRef} aria-live="polite" style={{ listStyle: "none", margin: 0, padding: "6px 0", maxHeight: "min(46vh, 360px)", overflowY: "auto" }}>
            {steps.map(step => {
              const m = marker(step);
              const pending = step.phase === "approval" && (step.approval?.status || "pending") === "pending";
              return (
                <li key={step.id} style={{ display: "flex", gap: 10, padding: "7px 12px", alignItems: "flex-start" }}>
                  <span aria-hidden="true" style={{
                    width: 18, height: 18, borderRadius: 999, flexShrink: 0, marginTop: 1,
                    display: "grid", placeItems: "center", fontSize: 11, fontWeight: 700, color: "white",
                    background: m.spin ? "transparent" : m.color,
                    border: m.spin ? `2px solid ${m.color}` : 0, borderTopColor: m.spin ? "transparent" : undefined,
                    boxSizing: "border-box", animation: m.spin ? "agentSpin .8s linear infinite" : undefined,
                  }}>{m.glyph}</span>
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div style={{ fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{stepTitle(step)}</div>
                    <div style={{ color: step.phase === "error" ? "#b91c1c" : "var(--muted-fg)", fontSize: 11.5, marginTop: 1, overflowWrap: "anywhere" }}>{stepDetail(step)}</div>
                  </div>
                  {pending && onOpenApprovals && (
                    <button type="button" onClick={onOpenApprovals}
                      style={{ flexShrink: 0, height: 24, padding: "0 8px", border: "1px solid #d97706", borderRadius: 5, background: "#fffbeb", color: "#92400e", cursor: "pointer", font: "inherit", fontSize: 11, fontWeight: 600 }}>
                      {at("agent.review", "Review →")}
                    </button>
                  )}
                </li>
              );
            })}
          </ol>
        )}
        {collapsed && waiting > 0 && (
          <div style={{ padding: "0 12px 10px 30px", color: "#92400e", fontSize: 11.5 }}>{at("agent.approval.pending", "Waiting for your approval")}</div>
        )}
        <style>{"@keyframes agentSpin{to{transform:rotate(360deg)}}@keyframes agentPulse{0%{transform:scale(.6);opacity:.7}100%{transform:scale(1.6);opacity:0}}"}</style>
      </section>
    );
  }

  window.AgentActivityPanel = AgentActivityPanel;
  // La pantalla Agentes (app/agents.jsx) pinta los mismos pasos en una lista
  // completa. Comparten estos ayudantes en vez de copiarlos: si cambia una
  // fase o un resumen, el aviso flotante y la pantalla no pueden discrepar.
  window.AgentStepHelpers = { stepTitle, stepDetail, marker, isActive, RECENT_MS, FAST_POLL_MS, SLOW_POLL_MS };
})();
