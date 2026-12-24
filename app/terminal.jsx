// Agents → Terminal: a shell on the computer Lintaya runs on, to use an agent
// such as codex by hand (server/routes/local-terminal.js). It draws with the
// same xterm.js window as the SSH console in app/vms.jsx.
(function () {
  const { useState, useEffect, useCallback, useRef } = React;
  const tt = (key, vars) => window.I18N?.t(key, "", vars) || key;
  const FOLDER_KEY = "lintaya.terminal.folder";
  const KNOWN_ERRORS = ["TERMINAL_FOLDER_INVALID", "TERMINAL_ALREADY_OPEN", "TERMINAL_NOT_FOUND", "TERMINAL_NOT_LOCAL", "TERMINAL_DISABLED", "TERMINAL_UNAVAILABLE"];

  // The key that lets this page back into its terminal. Only in memory: another
  // screen of Lintaya and back keeps it, a reload asks for the password again.
  let held = null;

  const card = { background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 10, padding: 16 };
  const muted = { color: "var(--muted-fg)", fontSize: 12.5, lineHeight: 1.5, margin: 0 };
  const code = { fontFamily: "var(--font-mono)", fontSize: 12, padding: "2px 6px", borderRadius: 4, background: "var(--muted)", color: "var(--fg)" };

  function Button({ primary, ...props }) {
    return <button type="button" {...props} style={{
      height: 32, padding: "0 12px", borderRadius: 6, font: "inherit", fontSize: 12.5, fontWeight: primary ? 600 : 500, whiteSpace: "nowrap",
      border: `1px solid ${primary ? "var(--accent)" : "var(--border)"}`, background: primary ? "var(--accent)" : "transparent", color: primary ? "white" : "var(--fg)",
      cursor: props.disabled ? "default" : "pointer", opacity: props.disabled ? 0.55 : 1,
    }} />;
  }

  // The window itself. `onEnd` says why it stopped: exit, closed, moved,
  // refused, failed, lost or unloaded.
  function Screen({ session, onEnd }) {
    const box = useRef(null);
    const ended = useRef(onEnd);
    ended.current = onEnd;

    useEffect(() => {
      let gone = false, term, ws, observer, replaying = false, reason = "lost";
      const say = message => { if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(message)); };
      const finish = why => { if (!gone) ended.current(why); };
      window.loadXterm().then(() => {
        if (gone) return;
        term = new window.Terminal({ ...window.XTERM_OPTIONS, scrollback: 5000, minimumContrastRatio: 4.5 });
        const fit = new window.FitAddon.FitAddon();
        term.loadAddon(fit);
        term.open(box.current);
        fit.fit();
        // Ctrl+C copies when there is a selection and interrupts when there is
        // none. Ctrl+V is left to the browser, whose paste xterm.js understands.
        term.attachCustomKeyEventHandler(event => {
          if (event.type !== "keydown" || !(event.ctrlKey || event.metaKey) || event.altKey) return true;
          const key = event.key.toLowerCase();
          if (key === "c" && term.hasSelection()) { window.setTimeout(() => term.clearSelection(), 0); return false; }
          return key !== "v";
        });
        // Old output can hold questions to the terminal. Answering them again
        // would type the answers into whatever is running now.
        term.onData(data => { if (!replaying) say({ type: "data", data }); });
        term.onResize(({ cols, rows }) => say({ type: "resize", cols, rows }));
        observer = new ResizeObserver(() => { try { fit.fit(); } catch { /* hidden */ } });
        observer.observe(box.current);

        ws = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/api/terminal/socket`);
        ws.onopen = () => say({ id: session.id, key: session.key, cols: term.cols, rows: term.rows });
        ws.onmessage = event => {
          if (gone) return;
          const message = JSON.parse(event.data);
          if (message.type === "data") term.write(message.data);
          else if (message.type === "ready") {
            replaying = Boolean(message.replay);
            if (replaying) term.write(message.replay, () => { replaying = false; });
            term.focus();
          } else reason = message.type;
        };
        ws.onclose = () => finish(reason);
      }).catch(() => finish("unloaded"));
      return () => { gone = true; observer?.disconnect(); ws?.close(); term?.dispose(); };
    }, [session.id, session.key]);

    // The padding goes outside: the fit addon measures the inner box whole.
    return (
      <div data-testid="local-terminal" style={{ height: "max(320px, calc(100dvh - 240px))", padding: 8, boxSizing: "border-box", borderRadius: 8, background: window.XTERM_OPTIONS.theme.background }}>
        <div ref={box} style={{ height: "100%", overflow: "hidden" }} />
      </div>
    );
  }

  function AgentTerminalPanel() {
    window.I18N?.useLocale?.();
    const [status, setStatus] = useState(null);
    const [session, setSession] = useState(held);
    const [cwd, setCwd] = useState(() => { try { return localStorage.getItem(FOLDER_KEY) || ""; } catch { return ""; } });
    const [notice, setNotice] = useState({ key: "", failed: false });
    const [busy, setBusy] = useState(false);
    const [asking, setAsking] = useState(false);
    const mounted = useRef(true);
    const keep = next => { held = next; if (mounted.current) setSession(next); };

    const load = useCallback(async () => {
      try {
        const next = await window.HQ_API.request("/api/terminal");
        if (!mounted.current) return;
        setStatus(next);
        if (next.folders) setCwd(current => current || next.folders[0]);
        if (held && next.session?.id !== held.id) keep(null);
      } catch { if (mounted.current) setStatus({ failed: true }); }
    }, []);
    useEffect(() => {
      mounted.current = true;
      load();
      return () => { mounted.current = false; };
    }, [load]);

    const run = async action => {
      setBusy(true); setNotice({ key: "", failed: false });
      try { await action(); return true; } catch (error) {
        if (error.code !== "APPROVAL_CANCELLED") {
          if (mounted.current) setNotice({ key: KNOWN_ERRORS.includes(error.code) ? `terminal.error.${error.code}` : "terminal.error.generic", failed: true });
          await load();
        }
        return false;
      } finally { if (mounted.current) setBusy(false); }
    };
    const enter = path => run(async () => {
      const { session: opened } = await window.HQ_API.approvalRequest(path, { method: "POST", ...(path.endsWith("/attach") ? {} : { body: { cwd } }) });
      try { localStorage.setItem(FOLDER_KEY, opened.cwd); } catch { /* storage blocked */ }
      keep({ id: opened.id, key: opened.key, cwd: opened.cwd });
    });
    const close = () => run(async () => {
      const path = `/api/terminal/session/${(session || status.session).id}`;
      if (session) await window.HQ_API.request(path, { method: "DELETE", headers: { "X-Terminal-Key": session.key } });
      else await window.HQ_API.approvalRequest(path, { method: "DELETE" });
      keep(null);
      await load();
    });
    const onEnd = why => {
      keep(null);
      setNotice({ key: `terminal.end.${why}`, failed: !["exit", "closed", "moved"].includes(why) });
      load();
    };

    const waiting = !session && status?.session;
    let body = null;
    if (session) {
      body = (
        <>
          <div style={{ display: "flex", gap: 12, alignItems: "center" }}>
            <div style={{ flex: 1, minWidth: 0, display: "grid", gap: 4, justifyItems: "start" }}>
              <span title={session.cwd} style={{ ...code, maxWidth: "100%", boxSizing: "border-box", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{session.cwd}</span>
              <p style={muted}>{tt("terminal.hint")}</p>
            </div>
            <Button disabled={busy} onClick={() => setAsking(true)}>{tt("terminal.close")}</Button>
          </div>
          <Screen session={session} onEnd={onEnd} />
        </>
      );
    } else if (status?.failed) body = <div style={card}><p style={muted}>{tt("terminal.loadFailed")} <Button onClick={load}>{tt("terminal.retry")}</Button></p></div>;
    else if (status && !status.enabled) body = <div style={card}><p style={muted}>{tt("terminal.off")} <span style={code}>LINTAYA_LOCAL_TERMINAL=1</span></p></div>;
    else if (status && !status.local) body = <div style={card}><p style={muted}>{tt("terminal.notLocal")}</p></div>;
    else if (status && !status.available) body = <div style={card}><p style={muted}>{tt("terminal.error.TERMINAL_UNAVAILABLE")}</p></div>;
    else if (waiting) {
      body = (
        <div style={{ ...card, display: "flex", flexWrap: "wrap", gap: 10, alignItems: "center" }}>
          <p style={{ ...muted, flex: "1 1 280px" }}>{tt("terminal.waiting")} <span style={{ ...code, overflowWrap: "anywhere" }}>{waiting.cwd}</span></p>
          <Button disabled={busy} onClick={() => setAsking(true)}>{tt("terminal.close")}</Button>
          <Button primary disabled={busy} onClick={() => enter(`/api/terminal/session/${waiting.id}/attach`)}>{tt("terminal.back")}</Button>
        </div>
      );
    } else if (status) {
      body = (
        <form style={{ ...card, display: "grid", gap: 10 }} onSubmit={event => { event.preventDefault(); if (!busy && cwd.trim()) enter("/api/terminal/session"); }}>
          <label htmlFor="terminal-folder" style={{ fontSize: 13, fontWeight: 600 }}>{tt("terminal.folder")}</label>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
            <input id="terminal-folder" list="terminal-folders" value={cwd} onChange={event => setCwd(event.target.value)} spellCheck={false} autoComplete="off"
              style={{ flex: "1 1 280px", minWidth: 0, height: 32, boxSizing: "border-box", padding: "0 10px", border: "1px solid var(--border)", borderRadius: 6, background: "var(--surface)", color: "var(--fg)", fontFamily: "var(--font-mono)", fontSize: 12.5 }} />
            <datalist id="terminal-folders">{(status.folders || []).map(folder => <option key={folder} value={folder} />)}</datalist>
            <Button primary type="submit" disabled={busy || !cwd.trim()}>{busy ? tt("terminal.opening") : tt("terminal.open")}</Button>
          </div>
          <p style={muted}>{tt("terminal.warning")}</p>
        </form>
      );
    }

    return (
      <div style={{ padding: 20, maxWidth: 1480, margin: "0 auto", boxSizing: "border-box", display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: 14 }}>
        <header>
          <h1 style={{ margin: 0, fontSize: 20 }}>{tt("terminal.title")}</h1>
          <p style={{ ...muted, marginTop: 4 }}>{tt("terminal.subtitle")}</p>
        </header>
        <p role="status" style={{ margin: 0, fontSize: 12.5, color: notice.failed ? "var(--err)" : "var(--fg)", display: notice.key ? "block" : "none" }}>{notice.key && tt(notice.key)}</p>
        {body}
        {asking && <window.ConfirmModal title={tt("terminal.close")} message={tt("terminal.closeAsk")} confirmLabel={tt("terminal.close")} cancelLabel={tt("terminal.keep")} busyLabel={tt("terminal.closing")}
          onConfirm={close} onClose={() => setAsking(false)} />}
      </div>
    );
  }

  window.AgentTerminalPanel = AgentTerminalPanel;
})();
