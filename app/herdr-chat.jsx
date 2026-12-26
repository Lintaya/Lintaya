(function () {
  const { useEffect, useLayoutEffect, useRef, useState } = React;
  const labels = { idle: "free", done: "free", working: "working", blocked: "blocked", error: "error", exited: "exited" };
  const errors = {
    HERDR_BUSY: "busy", HERDR_AGENT_CHANGED: "changed", HERDR_NOT_WORKING: "notWorking",
    HERDR_INVALID_INPUT: "invalidText", HERDR_SUBMIT_INVALID: "stale", HERDR_DISABLED: "off",
    HERDR_LOCAL_ONLY: "localOnly", HERDR_STARTING: "starting", HERDR_UNCONFIRMED: "unconfirmed", blocked: "waiting", status_mismatch: "notReady", unavailable: "retry",
  };
  const errorKey = e => e.code || e.payload?.code;
  const expired = e => /^APPROVAL_(SESSION_REQUIRED|PASSWORD_NOT_CONFIGURED|PASSWORD_FILE_INVALID)$/.test(errorKey(e));
  const buttonStyle = { padding: "8px 12px", borderRadius: 6, background: "var(--surface)", color: "var(--fg)",
    font: "inherit", border: "1px solid var(--border)", cursor: "pointer" };

  function HerdrChat({ agent, button, onClose }) {
    window.I18N.useLocale();
    const t = window.I18N.t;
    const api = window.HQ_API;
    const base = "/api/connectors/herdr/agents/" + encodeURIComponent(agent.address);
    const [state, setState] = useState(null);
    const [screen, setScreen] = useState("");
    const [problem, setProblem] = useState("");
    const [draft, setDraft] = useState("");
    const [delivery, setDelivery] = useState(null);
    const [busy, setBusy] = useState(false);
    const [confirm, setConfirm] = useState(false);
    const [boxEmpty, setBoxEmpty] = useState(false);
    const [lost, setLost] = useState(false); // No answer from Lintaya: the message may have arrived.
    const [generation, renew] = useState(0);
    const panel = useRef(null), display = useRef(null), follow = useRef(true);
    const identity = useRef(null), sending = useRef(false), composing = useRef(false), texts = useRef(new Map()), seenLate = useRef(null);
    const trigger = useRef(null);

    useLayoutEffect(() => {
      panel.current.focus();
      return () => button?.focus();
    }, [button]);
    useLayoutEffect(() => {
      if (follow.current && display.current) display.current.scrollTop = display.current.scrollHeight;
    }, [screen]);
    // Controls disappear or turn off as the agent moves on: keep the keyboard in the panel.
    useEffect(() => {
      const frame = requestAnimationFrame(() => {
        if (!confirm && document.activeElement === document.body) panel.current?.focus();
      });
      return () => cancelAnimationFrame(frame);
    }, [busy, confirm, state?.status, delivery]);

    // Clear the box only if it still holds the message that arrived.
    function forget(id) {
      const sent = texts.current.get(id);
      texts.current.delete(id);
      if (sent) setDraft(text => text.trim() === sent ? "" : text);
    }
    function lock() {
      setState(null);
      setScreen("");
      setConfirm(false);
      renew(v => v + 1);
    }
    useEffect(() => {
      let stopped = false, timer, expiry, active, unlocking = false;
      function pause() {
        clearTimeout(timer);
        active?.abort();
        active = null;
      }
      function expire() {
        pause();
        clearTimeout(expiry);
        if (!stopped) lock();
      }
      async function refresh() {
        if (stopped || document.hidden || active || unlocking) return;
        clearTimeout(timer);
        const request = new AbortController();
        active = request;
        const options = { signal: request.signal };
        try {
          const current = await api.approvalRequestOnce(base, options);
          if (request.signal.aborted) return;
          if (identity.current != null && identity.current !== current.createdMs) {
            throw Object.assign(new Error(), { code: "HERDR_AGENT_CHANGED" });
          }
          // The address may belong to another agent since the card was drawn.
          if (identity.current == null && (current.client !== agent.client || current.name !== agent.name)) {
            throw Object.assign(new Error(), { code: "HERDR_AGENT_CHANGED" });
          }
          identity.current = current.createdMs;
          const page = await api.approvalRequestOnce(base + "/screen?createdMs=" + current.createdMs, options);
          if (request.signal.aborted) return;
          setState(current);
          setScreen(page.text);
          setProblem("");
          setDelivery(old => old?.result === "started" && current.turn > old.turn ? { result: "finished" } : old);
          if (current.late && current.late !== seenLate.current) {
            seenLate.current = current.late;
            // It started late: leaving the same text ready would invite sending it twice.
            setDelivery(null);
            forget(current.late);
          }
        } catch (e) {
          if (request.signal.aborted) return;
          if (expired(e)) return expire();
          setScreen("");
          setState(null);
          const code = errorKey(e);
          setProblem(errors[code] || (code?.startsWith("herdr.") ? code.slice(6) : "retry"));
          if (code === "HERDR_AGENT_CHANGED") stopped = true;
        } finally {
          if (!stopped && !request.signal.aborted) {
            active = null;
            timer = setTimeout(refresh, 2000);
          }
        }
      }
      async function resume() {
        if (document.hidden) return pause();
        if (stopped || unlocking) return;
        unlocking = true;
        try {
          const until = await api.ensureApproval();
          if (stopped) return;
          clearTimeout(expiry);
          expiry = setTimeout(expire, Math.max(0, until - Date.now()));
          unlocking = false;
          refresh();
        } catch {
          if (!stopped) onClose();
        }
      }
      trigger.current = refresh;
      document.addEventListener("visibilitychange", resume);
      resume();
      return () => {
        stopped = true;
        trigger.current = null;
        pause();
        clearTimeout(expiry);
        document.removeEventListener("visibilitychange", resume);
      };
    }, [base, generation, onClose]);

    const ready = ["idle", "done"].includes(state?.status);
    const pending = state?.unconfirmed;
    const sendingNow = busy || state?.busy;
    const canPress = ready && !sendingNow && !!pending?.sendId;
    const canSend = ready && !sendingNow && !!draft.trim() && (!(pending || lost) || boxEmpty);
    async function act(action) {
      const interrupt = action === "interrupt";
      if (sending.current || (interrupt ? state?.status !== "working" : action === "submit" ? !canPress : !canSend)) return;
      sending.current = true;
      setBusy(true);
      const body = { createdMs: state.createdMs };
      try {
        if (!interrupt) {
          body.requestId = crypto.randomUUID();
          texts.current.set(body.requestId, action === "submit" ? texts.current.get(pending.sendId) : draft.trim());
          if (action === "submit") body.sendId = pending.sendId;
          else { body.text = draft.trim(); body.boxEmpty = boxEmpty; }
        }
        const result = await api.approvalRequestOnce(base + "/" + action, { method: "POST", body });
        if (interrupt) {
          setDelivery({ result: "interrupted" });
        } else {
          setDelivery(result);
          setBoxEmpty(false);
          setLost(false);
          // Until the next refresh, treat the send as pending so a second one cannot follow it.
          if (result.result === "unconfirmed") {
            setState(old => old && { ...old, unconfirmed: { sendId: action === "send" ? body.requestId : null } });
          }
          if (result.result === "started") forget(body.requestId);
        }
      } catch (e) {
        if (expired(e)) lock();
        const reason = errors[e.payload?.reason] || errors[errorKey(e)];
        // 503 is answered before anything reaches the terminal.
        const uncertain = !interrupt && (!e.status || e.status >= 500 && e.status !== 503) && !expired(e);
        const code = errorKey(e);
        if (uncertain) { setLost(true); setBoxEmpty(false); }
        setDelivery({ result: uncertain ? "unconfirmed" : reason || (code?.startsWith("herdr.") ? code.slice(6) : "retry") });
      } finally {
        sending.current = false;
        setBusy(false);
        trigger.current?.();
      }
    }

    function keys(e) {
      if (e.nativeEvent.isComposing) return;
      if (e.key === "Escape" && !confirm) { e.stopPropagation(); onClose(); }
      if (e.key !== "Tab") return;
      const root = confirm ? panel.current.querySelector("[role=alertdialog]") : panel.current;
      const nodes = root.querySelectorAll("button:enabled,input:enabled,[tabindex='0']");
      const first = nodes[0], last = nodes[nodes.length - 1];
      if (e.shiftKey && (e.target === first || e.target === panel.current)) {
        e.preventDefault(); last.focus();
      } else if (!e.shiftKey && e.target === last) { e.preventDefault(); first.focus(); }
    }
    const title = [window.agentName?.(agent.client) || agent.client, agent.name, agent.address].filter(Boolean).join(" · ");
    return ReactDOM.createPortal(
      <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,.35)", zIndex: 550, display: "flex", justifyContent: "flex-end" }}>
        <section ref={panel} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="herdr-agent" onKeyDown={keys}
          style={{ background: "var(--surface)", color: "var(--fg)", width: "min(100%, 700px)", boxSizing: "border-box",
            display: "flex", flexDirection: "column", gap: 10, padding: 16, fontSize: 14, overflowWrap: "anywhere", overflowY: "auto" }}>
          <header style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
            <h2 id="herdr-agent" style={{ margin: 0, fontSize: 17 }}>{title}</h2>
            <button type="button" style={buttonStyle} onClick={onClose}>{t("herdr.close")}</button>
          </header>
          <div>{agent.folder}</div>
          <div role="status">
            {problem ? t("herdr." + problem) : state ? t("herdr." + (labels[state.status] || "unknown")) : t("herdr.loading")}
            {state?.status === "blocked" && <strong> · {state.kind && t("herdr." + state.kind) + " · "}{t("herdr.waiting")}</strong>}
          </div>
          <small>{t("herdr.secrets")}</small>
          <pre ref={display} tabIndex={0} aria-label={t("herdr.screen")}
            onScroll={e => { const el = e.currentTarget; follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24; }}
            style={{ flex: "1 1 0", minHeight: 100, margin: 0, padding: 12, whiteSpace: "pre-wrap", overflowWrap: "anywhere",
              overflow: "auto", background: "#101722", color: "#e2e8f0", borderRadius: 8, font: "13px/1.5 var(--font-mono, monospace)" }}>{screen}</pre>
          <div role="status">{sendingNow ? t("herdr.sending") : delivery && (ready || delivery.result !== "unconfirmed") ? t("herdr." + (errors[delivery.reason] || delivery.result)) : ready && pending ? t("herdr.unconfirmed") : state?.late && t("herdr.late")}</div>
          {ready && !busy && (pending || lost) && (
            <div>
              {pending?.sendId && <div><button type="button" style={{ ...buttonStyle, opacity: canPress ? 1 : .6 }} disabled={!canPress}
                onClick={() => act("submit")}>{t("herdr.press")}</button> {t("herdr.pressHelp")}</div>}
              <label style={{ display: "block", marginTop: 8 }}>
                <input type="checkbox" checked={boxEmpty} onChange={e => setBoxEmpty(e.target.checked)} /> {t("herdr.boxEmpty")}
              </label>
            </div>
          )}
          {state?.status === "working" && <button type="button" style={buttonStyle} disabled={busy} onClick={() => setConfirm(true)}>{t("herdr.interrupt")}</button>}
          <div style={{ display: "flex", gap: 8 }}>
            <input aria-label={t("herdr.message")} placeholder={t("herdr.message")} autoComplete="off" readOnly={!ready || busy} aria-disabled={!ready || busy} value={draft}
              style={{ ...buttonStyle, cursor: "text", minWidth: 0, flex: 1, opacity: ready && !busy ? 1 : .6 }}
              onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; }}
              onPaste={e => {
                if (/[\p{Cc}\u2028\u2029]/u.test(e.clipboardData.getData("text"))) {
                  e.preventDefault(); setDelivery({ result: "invalidText" });
                }
              }}
              onChange={e => { setDraft(e.target.value); setDelivery(null); }}
              onKeyDown={e => {
                if (e.key === "Enter" && !composing.current && !e.nativeEvent.isComposing && e.keyCode !== 229) {
                  e.preventDefault();
                  if (!e.repeat) act("send");
                }
              }} />
            <button type="button" style={{ ...buttonStyle, opacity: canSend ? 1 : .6 }} disabled={!canSend} onClick={() => act("send")}>{t("herdr.send")}</button>
          </div>
          {confirm && <window.ConfirmModal title={t("herdr.interrupt")} message={t("herdr.confirmInterrupt")} confirmLabel={t("herdr.interrupt")} busyLabel={t("herdr.interrupting")}
            onConfirm={() => act("interrupt")} onClose={() => setConfirm(false)} />}
        </section>
      </div>, document.body
    );
  }
  window.HerdrChat = HerdrChat;
})();
