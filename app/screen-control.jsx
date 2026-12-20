// Screen control — the browser half of server/routes/screen.js. While this tab
// is visible it keeps the event stream open, tells the server which views it can
// open, and carries out what an external agent (MCP) asks for: open a view or
// re-read the lists. Every change of view shows a notice with a way back, and
// nothing moves while the person has work open: then it asks first.
(function () {
  const { useState, useEffect, useRef } = React;
  const sct = (key, fallback, vars) => window.I18N?.t(key, fallback, vars) || fallback || key;

  const STORAGE_KEY = "hq.screenControl";
  const CHANGED_EVENT = "hq:screen-control-changed";
  const NOTICE_MS = 10000;
  const RETRY_MS = [1000, 3000, 10000, 30000];

  // ── Preference (Settings → Navigation), per browser and on by default ───────
  function isEnabled() {
    try { return localStorage.getItem(STORAGE_KEY) !== "off"; } catch { return true; }
  }
  function setEnabled(enabled) {
    try { localStorage.setItem(STORAGE_KEY, enabled ? "on" : "off"); } catch { /* applies to this page only */ }
    window.dispatchEvent(new CustomEvent(CHANGED_EVENT, { detail: { enabled } }));
  }
  function useScreenControlEnabled() {
    const [enabled, setState] = useState(isEnabled);
    useEffect(() => {
      const onChange = event => setState(event.detail.enabled);
      window.addEventListener(CHANGED_EVENT, onChange);
      return () => window.removeEventListener(CHANGED_EVENT, onChange);
    }, []);
    return [enabled, setEnabled];
  }

  // ── Holds: an editor calls useScreenHold() while leaving it would lose work ──
  let holds = 0;
  function useScreenHold() {
    useEffect(() => {
      holds += 1;
      return () => { holds -= 1; };
    }, []);
  }

  const REFRESH_EVENTS = {
    boards: ["hq:module-pages-changed", "hq:custom-blocks-changed"],
    dashboards: ["hq:dashboards-changed"],
    connectors: ["hq:connector-config-changed", "hq:connector-status-changed"],
    tags: ["hq:tags-changed"],
  };
  function refresh(scope) {
    const scopes = scope === "all" ? Object.keys(REFRESH_EVENTS) : [scope];
    scopes.flatMap(name => REFRESH_EVENTS[name] || []).forEach(name => window.dispatchEvent(new CustomEvent(name)));
  }

  // EventSource cannot send the Bearer header, and a token does not belong in a
  // URL, so the stream is read from fetch(). Resolves when the server closes it.
  async function readEvents(signal, onEvent) {
    const response = await fetch("/api/screen/events", {
      headers: { Authorization: `Bearer ${window.HQ_API.getToken()}` }, cache: "no-store", signal,
    });
    if (!response.ok || !response.body) throw new Error(`screen-events-${response.status}`);
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      buffer += decoder.decode(value, { stream: true });
      let end;
      while ((end = buffer.indexOf("\n\n")) !== -1) {
        const lines = buffer.slice(0, end).split("\n");
        buffer = buffer.slice(end + 2);
        const name = lines.find(line => line.startsWith("event: "))?.slice(7);
        const data = lines.find(line => line.startsWith("data: "))?.slice(6);
        if (name && data) onEvent(name, JSON.parse(data));
      }
    }
  }

  const post = (path, body) => window.HQ_API.request(path, { method: "POST", body }).catch(() => {});

  function ScreenControl({ route, views, onNavigate }) {
    window.I18N?.useLocale?.();
    const [enabled] = useScreenControlEnabled();
    const [notice, setNotice] = useState(null); // { kind: "moved" | "ask", view, title, from }
    const live = useRef({});
    live.current = { route, views, onNavigate };
    const screenId = useRef(null);
    const typed = useRef(false);

    // Typing in the current view counts as open work until the view changes.
    useEffect(() => {
      typed.current = false;
      // Going anywhere else by hand answers the question and outdates the notice.
      setNotice(current => (current?.kind === "moved" && current.view === route ? current : null));
      const onInput = event => {
        if (event.target.type !== "search" && event.target.closest?.("main")) typed.current = true;
      };
      document.addEventListener("input", onInput, true);
      return () => document.removeEventListener("input", onInput, true);
    }, [route]);

    useEffect(() => {
      if (notice?.kind !== "moved") return;
      const timer = window.setTimeout(() => setNotice(null), NOTICE_MS);
      return () => window.clearTimeout(timer);
    }, [notice]);

    const isHeld = () => holds > 0 || typed.current || live.current.route === "ssh"
      || Boolean(document.querySelector('[role="dialog"][aria-modal="true"]'));

    const move = view => {
      const from = live.current.route;
      setNotice({ kind: "moved", view: view.id, title: view.title, from });
      live.current.onNavigate(view.id);
    };

    const handle = command => {
      const answer = status => post(`/api/screen/commands/${command.id}/ack`, { screenId: screenId.current, status });
      if (command.type === "refresh") {
        refresh(command.scope);
        return answer("applied");
      }
      const view = live.current.views.find(entry => entry.id === command.view);
      if (command.type !== "show" || !view) return answer("unavailable");
      if (view.id === live.current.route) return answer("applied");
      if (isHeld()) {
        setNotice({ kind: "ask", view: view.id, title: view.title });
        return answer("asked");
      }
      move(view);
      return answer("applied");
    };
    const handleRef = useRef(handle);
    handleRef.current = handle;

    // Connected only while visible. Besides being what "on screen" means, an
    // open stream takes one of the few connections a browser allows per host,
    // so a handful of background tabs would leave the visible one without any.
    useEffect(() => {
      if (!enabled) return;
      let controller = null;
      let timer = null;
      let attempt = 0;

      const connect = async () => {
        if (controller || document.hidden) return;
        const own = controller = new AbortController();
        try {
          if (!window.HQ_API.getToken()) throw new Error("signed-out");
          await readEvents(own.signal, (name, data) => {
            if (own.signal.aborted) return;
            if (name === "hello") {
              attempt = 0;
              screenId.current = data.screenId;
              post("/api/screen/state", { screenId: data.screenId, views: live.current.views, focused: document.hasFocus() });
            } else if (name === "command") {
              handleRef.current(data);
            }
          });
        } catch { /* server restarting, signed out, or an older server: retry below */ }
        if (controller !== own) return;
        controller = null;
        screenId.current = null;
        timer = window.setTimeout(connect, RETRY_MS[Math.min(attempt++, RETRY_MS.length - 1)]);
      };
      const disconnect = () => {
        window.clearTimeout(timer);
        const open = controller;
        controller = null;
        screenId.current = null;
        open?.abort();
      };
      const onVisibility = () => {
        disconnect();
        if (!document.hidden) { attempt = 0; connect(); }
      };
      const onFocus = () => {
        if (screenId.current) post("/api/screen/state", { screenId: screenId.current, focused: true });
      };
      connect();
      document.addEventListener("visibilitychange", onVisibility);
      window.addEventListener("focus", onFocus);
      return () => {
        document.removeEventListener("visibilitychange", onVisibility);
        window.removeEventListener("focus", onFocus);
        disconnect();
      };
    }, [enabled]);

    // Boards and Dashboards load, appear and get renamed after connecting.
    const viewsKey = JSON.stringify(views);
    useEffect(() => {
      if (screenId.current) post("/api/screen/state", { screenId: screenId.current, views: live.current.views });
    }, [viewsKey]);

    if (!enabled || !notice) return null;
    const asking = notice.kind === "ask";
    const button = primary => ({
      height: 28, padding: "0 12px", borderRadius: 6, cursor: "pointer", font: "inherit", fontSize: 12, fontWeight: 600,
      border: primary ? 0 : "1px solid var(--border)",
      background: primary ? "var(--accent)" : "var(--surface)", color: primary ? "white" : "var(--fg)",
    });
    return (
      <section role="status" aria-live="polite" data-lintaya-surface="screen-control" style={{
        position: "fixed", zIndex: 1200, top: 14, left: "50%", transform: "translateX(-50%)",
        width: "max-content", maxWidth: "calc(100vw - 24px)", boxSizing: "border-box",
        display: "flex", alignItems: "center", flexWrap: "wrap", gap: 10, padding: "9px 12px",
        background: "var(--surface)", color: "var(--fg)", border: "1px solid var(--border)", borderLeft: "3px solid var(--accent)",
        borderRadius: 9, boxShadow: "0 18px 40px -18px rgba(15,23,42,.45)", fontSize: 12.5,
      }}>
        <span style={{ overflowWrap: "anywhere" }}>
          {asking
            ? sct("screen.ask", "The agent wants to open {view}. You have work open here.", { view: notice.title })
            : sct("screen.moved", "The agent opened {view}", { view: notice.title })}
        </span>
        {asking ? (
          <>
            <button type="button" style={button(true)} onClick={() => move({ id: notice.view, title: notice.title })}>{sct("screen.open", "Open it")}</button>
            <button type="button" style={button(false)} onClick={() => setNotice(null)}>{sct("screen.stay", "Stay here")}</button>
          </>
        ) : (
          <button type="button" style={button(false)} onClick={() => { setNotice(null); onNavigate(notice.from); }}>{sct("screen.back", "Go back")}</button>
        )}
      </section>
    );
  }

  window.ScreenControl = ScreenControl;
  window.useScreenHold = useScreenHold;
  window.useScreenControlEnabled = useScreenControlEnabled;
})();
