// Assignments — work the person writes here for an external agent to take over
// MCP (server/routes/assignments.js). Sending, answering, resuming and putting
// one back ask for the approval password, because that text is what an agent
// acts on. Everything an agent writes is shown as plain text.
(function () {
  const { useState, useEffect, useCallback, useRef } = React;
  const at = (key, fallback, vars) => window.I18N?.t(key, fallback, vars) || fallback || key;
  const POLL_MS = 5000;
  const QUIET_MS = 20 * 60 * 1000;
  const JUST_ENDED_MS = 10 * 60 * 1000;
  const HOURS = [1, 24, 168];
  const MAX_INSTRUCTIONS = 8000;
  const OPEN = ["pending", "running", "question"];
  const TONES = { pending: "#64748b", running: "#0891b2", question: "#d97706", done: "#16a34a", failed: "#dc2626", cancelled: "#64748b", expired: "#64748b" };

  const nameOf = client => window.agentName?.(client) || client || at("agents.unknownClient", "Unknown agent");
  const timeOf = ms => new Date(ms).toLocaleString(window.I18N?.dateLocale?.(), { dateStyle: "short", timeStyle: "short" });
  const statusOf = status => at(`assignments.status.${status}`, status);
  const textOf = error => (["ASSIGNMENT_WRONG_STATE", "ASSIGNMENT_NOT_FOUND", "ASSIGNMENT_TEXT_TOO_LONG"].includes(error?.code)
    ? at(`assignments.error.${error.code}`) : at("assignments.error.generic", "", { message: error?.message || String(error) }));

  const card = { background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 10 };
  const muted = { color: "var(--muted-fg)", fontSize: 12 };
  const field = { width: "100%", boxSizing: "border-box", padding: "8px 10px", border: "1px solid var(--border)", borderRadius: 6, background: "var(--surface)", color: "var(--fg)", font: "inherit", fontSize: 13 };
  const plain = { margin: 0, whiteSpace: "pre-wrap", overflowWrap: "anywhere", fontSize: 13, lineHeight: 1.5 };
  const heading = { margin: "0 0 4px", fontSize: 11.5, fontWeight: 600, color: "var(--muted-fg)" };

  function Button({ primary, danger, ...props }) {
    const color = danger ? "var(--err)" : "var(--fg)";
    return <button type="button" {...props} style={{
      height: 32, padding: "0 12px", borderRadius: 6, font: "inherit", fontSize: 12.5, fontWeight: primary ? 600 : 500, whiteSpace: "nowrap",
      border: `1px solid ${primary ? "var(--accent)" : "var(--border)"}`, background: primary ? "var(--accent)" : "transparent", color: primary ? "white" : color,
      cursor: props.disabled ? "default" : "pointer", opacity: props.disabled ? 0.55 : 1,
    }} />;
  }

  function AssignmentsPanel() {
    window.I18N?.useLocale?.();
    const [data, setData] = useState(null);
    const [loadError, setLoadError] = useState("");
    const [notice, setNotice] = useState({ text: "", failed: false }); // about the last thing the person did
    const [busy, setBusy] = useState(false);
    const [asking, setAsking] = useState(null); // { kind: "cancel" | "remove", assignment }
    const [toggled, setToggled] = useState({}); // id -> what the person chose; kept here because a card changes group when it ends
    const mounted = useRef(true);

    const load = useCallback(async () => {
      try {
        const next = await window.HQ_API.request("/api/assignments");
        if (!Array.isArray(next?.assignments)) throw new Error("invalid-response");
        if (mounted.current) { setData(next); setLoadError(""); }
      } catch (failure) {
        if (mounted.current) setLoadError(`${at("assignments.loadFailed", "Could not read the assignments.")} ${failure.message || ""}`);
      }
    }, []);

    useEffect(() => {
      mounted.current = true;
      load();
      const timer = window.setInterval(() => { if (!document.hidden) load(); }, POLL_MS);
      return () => { mounted.current = false; window.clearInterval(timer); };
    }, [load]);

    // One path for every change: true when it was done, false when the person
    // closed the password dialog or the server refused.
    const run = useCallback(async (path, { method = "POST", body, approval = false, done = "" } = {}) => {
      setBusy(true); setNotice({ text: "", failed: false });
      try {
        const send = approval ? window.HQ_API.approvalRequest : window.HQ_API.request;
        await send(`/api/assignments${path}`, { method, ...(body ? { body } : {}) });
        if (mounted.current) setNotice({ text: done, failed: false });
        return true;
      } catch (failure) {
        if (failure.code !== "APPROVAL_CANCELLED" && mounted.current) setNotice({ text: textOf(failure), failed: true });
        return false;
      } finally {
        await load();
        if (mounted.current) setBusy(false);
        window.dispatchEvent(new Event("hq:assignments-changed"));
      }
    }, [load]);

    const assignments = data?.assignments || [];
    const open = assignments.filter(entry => OPEN.includes(entry.status));
    const finished = assignments.filter(entry => !OPEN.includes(entry.status));
    const rows = list => list.map(entry => <AssignmentCard key={entry.id} assignment={entry} busy={busy} run={run} ask={setAsking}
      expanded={toggled[entry.id] ?? opensByItself(entry)} onToggle={value => setToggled(current => ({ ...current, [entry.id]: value }))} />);

    return (
      <div style={{ padding: 20, maxWidth: 1480, margin: "0 auto", boxSizing: "border-box" }}>
        <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 12, flexWrap: "wrap", marginBottom: 16 }}>
          <div>
            <h1 style={{ fontSize: 22, fontWeight: 600, margin: 0, letterSpacing: -0.2 }}>{at("assignments.title", "Assignments")}</h1>
            <p style={{ margin: "4px 0 0", color: "var(--muted-fg)", fontSize: 13 }}>{at("assignments.subtitle")}</p>
          </div>
          {data && <Button disabled={busy} onClick={() => (data.paused ? run("/resume", { approval: true }) : run("/pause"))}>{data.paused ? at("assignments.resume", "Resume") : at("assignments.pause", "Pause")}</Button>}
        </div>

        {data?.paused && <div role="status" style={{ ...card, padding: "10px 12px", marginBottom: 12, fontSize: 12.5, borderColor: "#d97706" }}>{at("assignments.paused")}</div>}
        <div aria-live="polite">
          {loadError && <p style={{ margin: "0 0 12px", fontSize: 12.5, color: "var(--err)" }}>{loadError}</p>}
          {notice.text && <p style={{ margin: "0 0 12px", fontSize: 12.5, color: notice.failed ? "var(--err)" : "var(--fg)" }}>{notice.text}</p>}
        </div>

        <NewAssignment agents={data?.agents || []} busy={busy} run={run} />

        {!data ? !loadError && <p style={muted}>{at("assignments.loading", "Loading assignments…")}</p>
          : assignments.length === 0 ? <p style={{ ...muted, fontSize: 12.5 }}>{at("assignments.empty")}</p>
          : <>
            {open.length > 0 && <Group title={at("assignments.open", "Open")} count={open.length}>{rows(open)}</Group>}
            {finished.length > 0 && <Group title={at("assignments.finished", "Finished")} count={finished.length}>{rows(finished)}</Group>}
          </>}

        {asking && <window.ConfirmModal title={asking.assignment.title} message={at(asking.kind === "cancel" ? "assignments.cancelAsk" : "assignments.removeAsk")}
          confirmLabel={at(asking.kind === "cancel" ? "assignments.cancel" : "assignments.remove")}
          cancelLabel={at("assignments.keep", "Go back")} busyLabel={asking.kind === "cancel" ? at("assignments.cancelling", "Cancelling…") : undefined}
          onConfirm={() => (asking.kind === "cancel" ? run(`/${asking.assignment.id}/cancel`) : run(`/${asking.assignment.id}`, { method: "DELETE" }))}
          onClose={() => setAsking(null)} />}
      </div>
    );
  }

  function Group({ title, count, children }) {
    return <section style={{ marginTop: 20 }}><h2 style={{ fontSize: 13.5, fontWeight: 600, margin: "0 0 8px" }}>{title} <span style={{ color: "var(--muted-fg)", fontWeight: 500 }}>{count}</span></h2>{children}</section>;
  }

  function NewAssignment({ agents, busy, run }) {
    const [text, setText] = useState("");
    const [target, setTarget] = useState("");
    const [hours, setHours] = useState(24);
    const [copied, setCopied] = useState(false);
    const phrase = at("assignments.phrase", "Do the next Lintaya assignment");

    async function send(event) {
      event.preventDefault();
      if (busy || !text.trim()) return;
      const sent = await run("", { approval: true, done: at("assignments.sent"), body: { instructions: text, target: target || null, expiresInHours: hours } });
      if (sent) setText("");
    }
    async function copy() {
      try { await navigator.clipboard.writeText(phrase); setCopied(true); window.setTimeout(() => setCopied(false), 1500); } catch { /* the phrase is on screen to copy by hand */ }
    }

    return (
      <form onSubmit={send} style={{ ...card, padding: 16 }}>
        <label htmlFor="assignment-text" style={{ display: "block", fontSize: 13.5, fontWeight: 600, marginBottom: 6 }}>{at("assignments.new", "New assignment")}</label>
        <textarea id="assignment-text" value={text} maxLength={MAX_INSTRUCTIONS} rows={4} onChange={event => setText(event.target.value)} aria-describedby="assignment-help" placeholder={at("assignments.placeholder")} style={{ ...field, resize: "vertical", lineHeight: 1.5 }} />
        <p id="assignment-help" style={{ ...muted, margin: "4px 0 12px" }}>{at("assignments.noSecrets")}</p>
        <div style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "flex-end" }}>
          <label style={{ flex: "1 1 180px", maxWidth: 260, fontSize: 12 }}>{at("assignments.for", "For")}
            <select value={target} onChange={event => setTarget(event.target.value)} style={{ ...field, marginTop: 4, height: 34, padding: "0 8px" }}>
              <option value="">{at("assignments.anyAgent", "Any agent")}</option>
              {agents.map(client => <option key={client} value={client}>{nameOf(client) === client ? client : `${nameOf(client)} (${client})`}</option>)}
            </select>
          </label>
          <label style={{ flex: "1 1 180px", maxWidth: 260, fontSize: 12 }}>{at("assignments.expires")}
            <select value={hours} onChange={event => setHours(Number(event.target.value))} style={{ ...field, marginTop: 4, height: 34, padding: "0 8px" }}>
              {HOURS.map(value => <option key={value} value={value}>{at(`assignments.hours.${value}`)}</option>)}
            </select>
          </label>
          <span style={{ flex: 1 }} />
          <Button primary type="submit" disabled={busy || !text.trim()}>{busy ? at("assignments.working") : at("assignments.send")}</Button>
        </div>
        <div style={{ marginTop: 14, paddingTop: 12, borderTop: "1px solid var(--border)", display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", fontSize: 12.5 }}>
          <span>{at("assignments.howTo")}</span>
          <code style={{ padding: "3px 7px", borderRadius: 5, background: "var(--muted)", fontSize: 12 }}>{phrase}</code>
          <Button onClick={copy}>{copied ? at("assignments.copied") : at("assignments.copy")}</Button>
          <span style={{ ...muted, flexBasis: "100%" }}>{at("assignments.howToWhy")}</span>
        </div>
      </form>
    );
  }

  // What needs reading now: work in progress, a question, or an ending just in.
  const opensByItself = ({ status, updatedAt }) => ["running", "question"].includes(status)
    || (["done", "failed"].includes(status) && Date.now() - updatedAt < JUST_ENDED_MS);

  function AssignmentCard({ assignment, busy, run, ask, expanded, onToggle }) {
    const { id, status, title } = assignment;
    const active = status === "running" || status === "question";
    const [detail, setDetail] = useState(null);
    const [answer, setAnswer] = useState("");
    // The list carries the steps of the ones in progress; the rest are read on demand.
    const events = assignment.events || detail?.events || null;
    useEffect(() => {
      if (!expanded || assignment.events) return undefined;
      let cancelled = false;
      window.HQ_API.request(`/api/assignments/${id}`).then(value => { if (!cancelled) setDetail(value); }, () => {});
      return () => { cancelled = true; };
    }, [expanded, id, assignment.updatedAt, Boolean(assignment.events)]);

    async function reply(event) {
      event.preventDefault();
      if (busy || !answer.trim()) return;
      if (await run(`/${id}/answer`, { approval: true, body: { text: answer }, done: at("assignments.answered") })) setAnswer("");
    }

    const facts = [
      assignment.takenBy ? at(status === "done" ? "assignments.doneBy" : "assignments.takenBy", "", { name: nameOf(assignment.takenBy) })
        : assignment.target && at("assignments.forAgent", "", { name: nameOf(assignment.target) }),
      at("assignments.sentAt", "", { time: timeOf(assignment.createdAt) }),
      status === "pending" ? at("assignments.expiresAt", "", { time: timeOf(assignment.expiresAt) })
        : active && at("assignments.lastNews", "", { time: timeOf(assignment.updatedAt) }),
    ].filter(Boolean);
    // An ending is shown whole below, so it is not repeated among the steps.
    const steps = (events || []).filter(step => !["done", "failed"].includes(step.type));

    return (
      <article aria-labelledby={`assignment-${id}`} style={{ ...card, marginBottom: 10, borderColor: status === "question" ? "#d97706" : "var(--border)" }}>
        <header style={{ display: "flex", alignItems: "center", gap: 10, padding: "11px 14px" }}>
          <span aria-hidden="true" style={{ width: 9, height: 9, borderRadius: 999, background: TONES[status], flexShrink: 0 }} />
          <div style={{ minWidth: 0, flex: 1 }}>
            <h3 id={`assignment-${id}`} style={{ margin: 0, fontSize: 13.5, fontWeight: 600, overflowWrap: "anywhere" }}>{title}</h3>
            <div style={{ ...muted, marginTop: 2 }}><strong style={{ color: "var(--fg)", fontWeight: 600 }}>{statusOf(status)}</strong> · {facts.join(" · ")}</div>
          </div>
          <button type="button" onClick={() => onToggle(!expanded)} aria-expanded={expanded} aria-label={at("assignments.details", "", { title })}
            style={{ width: 32, height: 32, border: 0, borderRadius: 6, background: "transparent", color: "var(--muted-fg)", cursor: "pointer", fontSize: 14, lineHeight: 1 }}>{expanded ? "\u25b4" : "\u25be"}</button>
        </header>
        {expanded && (
          <div style={{ padding: "12px 14px 14px", borderTop: "1px solid var(--border)", display: "grid", gap: 14, gridTemplateColumns: "minmax(0, 1fr)" }}>
            <div><h4 style={heading}>{at("assignments.instructions")}</h4><p style={plain}>{assignment.instructions}</p></div>
            {steps.length > 0 && <div><h4 style={heading}>{at("assignments.history")}</h4>
              <ol style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 8 }}>
                {steps.map((step, index) => <li key={index}>
                  <div style={muted}>{at(`assignments.event.${step.type}`, step.type, { name: nameOf(step.type === "taken" ? step.text : assignment.takenBy) })} · {timeOf(step.createdAt)}</div>
                  {step.text && step.type !== "taken" && <p style={plain}>{step.text}</p>}
                </li>)}
              </ol></div>}
            {status === "running" && !steps.some(step => step.type === "progress") && <p style={{ ...muted, margin: 0 }}>{at("assignments.noNews")}</p>}
            {assignment.result && <div><h4 style={heading}>{at("assignments.result")}</h4><p style={plain}>{assignment.result}</p></div>}
            {assignment.links.length > 0 && <div><h4 style={heading}>{at("assignments.links")}</h4>
              <ul style={{ margin: 0, padding: 0, listStyle: "none", display: "grid", gap: 4, fontSize: 12.5 }}>
                {assignment.links.map(link => <li key={link}><a href={link} target="_blank" rel="noopener noreferrer" style={{ color: "var(--accent)", overflowWrap: "anywhere" }}>{link}</a></li>)}
              </ul></div>}
            {status === "question" && <form onSubmit={reply}>
              <label htmlFor={`answer-${id}`} style={{ ...heading, display: "block" }}>{at("assignments.answer")}</label>
              <textarea id={`answer-${id}`} rows={2} maxLength={4000} value={answer} onChange={event => setAnswer(event.target.value)} style={{ ...field, resize: "vertical" }} />
              <div style={{ marginTop: 8 }}><Button primary type="submit" disabled={busy || !answer.trim()}>{at("assignments.answerSend")}</Button></div>
            </form>}
            {active && Date.now() - assignment.updatedAt > QUIET_MS && <p style={{ ...muted, margin: 0 }}>{at("assignments.quiet")}</p>}
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              {["running", "question", "failed", "expired"].includes(status) && <Button disabled={busy} onClick={() => run(`/${id}/requeue`, { approval: true })}>{at("assignments.requeue")}</Button>}
              {OPEN.includes(status) ? <Button danger disabled={busy} onClick={() => ask({ kind: "cancel", assignment })}>{at("assignments.cancel")}</Button>
                : <Button danger disabled={busy} onClick={() => ask({ kind: "remove", assignment })}>{at("assignments.remove")}</Button>}
            </div>
          </div>
        )}
      </article>
    );
  }

  window.AssignmentsPanel = AssignmentsPanel;
})();
