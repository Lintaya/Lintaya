// Approval Center — SEC-003's small, dedicated human-control surface.
// It deliberately renders only data returned by the redacted approval API;
// raw action input and connector secrets never enter this view.
const { useState, useEffect, useCallback, useRef } = React;
const apt = (key, fallback, vars) => window.I18N?.t(key, fallback, vars) || fallback || key;

function ApprovalCenterView() {
  window.I18N?.useLocale();
  const [approvals, setApprovals] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [authRequired, setAuthRequired] = useState(false);
  const [accessToken, setAccessToken] = useState("");
  const [busyId, setBusyId] = useState("");
  const [notice, setNotice] = useState("");

  const load = useCallback(async () => {
    try {
      const rows = await window.HQ_API.request("/api/approvals?status=pending");
      setApprovals(Array.isArray(rows) ? rows : []);
      setError("");
      setAuthRequired(false);
    } catch (err) {
      setError(err.message || window.I18N.t("ui.approvals.loadFailed", "Could not load Approval Center."));
      setAuthRequired(err.status === 401);
    } finally { setLoading(false); }
  }, []);

  useEffect(() => {
    load();
    const timer = window.setInterval(load, 15000);
    return () => window.clearInterval(timer);
  }, [load]);

  async function resolve(id, decision) {
    setBusyId(id); setError(""); setNotice("");
    try {
      const result = decision === "approve"
        ? await window.HQ_API.approve(id)
        : await window.HQ_API.request(`/api/approvals/${encodeURIComponent(id)}/${decision}`, { method: "POST", body: {} });
      const status = result.approval?.status || (decision === "approve" ? "succeeded" : "rejected");
      setNotice(decision === "approve" ? window.I18N.t("ui.approvals.executed", "Action executed: {0}.", { 0: status }) : window.I18N.t("ui.approvals.rejected", "Request rejected."));
      await load();
      // The shell owns the navigation badge. Update it immediately instead of
      // waiting for its next background poll after a human resolution.
      window.dispatchEvent(new Event("hq:approvals-changed"));
    } catch (err) {
      if (err.code === "APPROVAL_CANCELLED") return;
      setError(err.message || window.I18N.t("ui.approvals.resolveFailed", "Could not resolve the request."));
    } finally { setBusyId(""); }
  }

  async function reconnect(event) {
    event.preventDefault();
    if (!accessToken.trim()) { setError(window.I18N.t("ui.approvals.enterToken", "Enter your Lintaya access token.")); return; }
    window.HQ_API.setToken(accessToken.trim());
    setAccessToken("");
    setLoading(true);
    await load();
  }

  return (
    <section data-lintaya-surface="approval-center" aria-labelledby="approval-center-title" style={{ maxWidth: 1480, margin: "0 auto", padding: 20, width: "100%", boxSizing: "border-box" }}>
      <header style={{ display: "flex", alignItems: "flex-end", justifyContent: "space-between", marginBottom: 18, flexWrap: "wrap", gap: 12 }}>
        <div>
          <h1 id="approval-center-title" style={{ fontSize: 22, fontWeight: 600, margin: 0, letterSpacing: -0.2 }}>{apt("approvals.title", "Approval Center")}</h1>
          <p style={{ margin: "4px 0 0", color: "var(--muted-fg)", fontSize: 13 }}>
            {approvals.length === 1 ? window.I18N.t("ui.approvals.onePending", "1 action requires human confirmation before it can run.") : window.I18N.t("ui.approvals.manyPending", "{count} actions require human confirmation before they can run.", { count: approvals.length })}
          </p>
        </div>
        <button type="button" onClick={load} disabled={loading} style={{ height: 32, padding: "0 12px", border: "1px solid var(--border)", borderRadius: 6, background: "white", cursor: loading ? "wait" : "pointer", font: "inherit", fontSize: 12.5, color: "var(--fg)" }}>{window.I18N.t("containers.refreshLogs", "↻ Refresh")}</button>
      </header>

      <div aria-live="polite" style={{ minHeight: error || notice ? 30 : 0, fontSize: 12.5, color: error ? "#b91c1c" : "#166534", marginBottom: error || notice ? 12 : 0 }}>{error || notice}</div>

      {authRequired ? <form onSubmit={reconnect} style={{ maxWidth: 520, border: "1px solid var(--border)", borderRadius: 8, padding: 16, background: "white" }}>
        <strong style={{ fontSize: 13.5 }}>{window.I18N.t("ui.approvals.reconnect", "Reconnect this session")}</strong>
        <p style={{ margin: "6px 0 12px", color: "var(--muted-fg)", fontSize: 12.5 }}>{window.I18N.t("ui.approvals.tokenHelp", "The token is stored only in this browser. You do not need to unlock the vault to review approvals.")}</p>
        <label htmlFor="approval-access-token" style={{ display: "block", fontSize: 11, fontWeight: 600, marginBottom: 5, color: "var(--muted-fg)", letterSpacing: 0.3, textTransform: "uppercase" }}>{window.I18N.t("ui.approvals.token", "Lintaya access token")}</label>
        <div style={{ display: "flex", gap: 8 }}>
          <input id="approval-access-token" type="password" autoComplete="current-password" value={accessToken} onChange={event => setAccessToken(event.target.value)} placeholder="HQ access token" style={{ flex: 1, minWidth: 0, height: 32, padding: "0 9px", border: "1px solid var(--border)", borderRadius: 6, font: "inherit", fontSize: 12.5 }} />
          <button type="submit" style={{ height: 32, border: "1px solid var(--accent)", borderRadius: 6, background: "var(--accent)", color: "white", padding: "0 12px", cursor: "pointer", font: "inherit", fontWeight: 600, fontSize: 12.5 }}>{window.I18N.t("ui.connect", "Connect")}</button>
        </div>
      </form> : loading ? <div style={{ border: "1px solid var(--border)", borderRadius: 8, background: "white", padding: "28px 14px", color: "var(--muted-fg)", textAlign: "center", fontSize: 12.5 }}>{apt("approvals.loading", "Loading requests…")}</div> : approvals.length === 0 ? (
        <div style={{ border: "1px dashed var(--border)", borderRadius: 8, background: "white", padding: "30px 24px", color: "var(--muted-fg)", textAlign: "center", fontSize: 12.5 }}>{window.I18N.t("ui.approvals.empty", "There are no actions pending approval.")} </div>
      ) : <div style={{ border: "1px solid var(--border)", borderRadius: 8, background: "white", overflowX: "auto" }}>
        <div role="list" aria-label={window.I18N.t("ui.approvals.pending", "Pending requests")} style={{ minWidth: 860 }}>
          <div aria-hidden="true" style={{ display: "grid", gridTemplateColumns: "minmax(220px, 1.35fr) minmax(120px, .7fr) minmax(180px, 1fr) minmax(160px, .8fr) auto", gap: 14, alignItems: "center", padding: "8px 12px", background: "var(--muted)", color: "var(--muted-fg)", fontSize: 10.5, letterSpacing: 0.5, textTransform: "uppercase", fontWeight: 600 }}>
            <span>{apt("approvals.action", "Action")}</span><span>{apt("approvals.connection", "Connection")}</span><span>{apt("approvals.requestedBy", "Requested by")}</span><span>{apt("approvals.expires", "Expires")}</span><span>{apt("approvals.actions", "Actions")}</span>
          </div>
          {approvals.map(approval => {
            const busy = busyId === approval.id;
            // Assistant write-tool proposals (create_board/create_content_block/
            // add_connector_block/create_dashboard) share this same ledger with
            // connector destructive actions, but they aren't destructive — they're
            // ordinary writes the model can't run without a human clicking
            // through. Blue "proposal" framing instead of amber "danger" framing
            // keeps that distinction visible instead of implying the assistant
            // did something risky.
            const isAssistant = approval.connectorTypeId === "assistant";
            const dotColor = isAssistant ? "#2563eb" : "#d97706";
            const badgeFg = isAssistant ? "#1d4ed8" : "#92400e";
            const badgeBg = isAssistant ? "#dbeafe" : "#fef3c7";
            const badgeText = isAssistant ? window.I18N.t("ui.approvals.proposal", "ASSISTANT PROPOSAL") : window.I18N.t("ui.approvals.required", "APPROVAL REQUIRED");
            const approveBorder = isAssistant ? "#1d4ed8" : "#b45309";
            const approveBg = isAssistant ? "#2563eb" : "#d97706";
            const approveLabel = isAssistant ? window.I18N.t("ui.approvals.create", "Approve and create") : window.I18N.t("ui.approvals.execute", "Approve and execute");
            return <article key={approval.id} role="listitem" style={{ display: "grid", gridTemplateColumns: "minmax(220px, 1.35fr) minmax(120px, .7fr) minmax(180px, 1fr) minmax(160px, .8fr) auto", gap: 14, alignItems: "center", padding: "13px 12px", borderTop: "1px solid var(--border)", fontSize: 12.5 }}>
              <div style={{ minWidth: 0 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 7, fontWeight: 600, fontSize: 13.5 }}>
                  <span aria-hidden="true" style={{ width: 8, height: 8, borderRadius: 999, background: dotColor, flexShrink: 0 }} />
                  <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{approval.actionTitle}</span>
                </div>
                <span style={{ display: "inline-block", marginTop: 5, color: badgeFg, background: badgeBg, borderRadius: 999, padding: "2px 7px", fontSize: 10, fontWeight: 700 }}>{badgeText}</span>
              </div>
              <strong style={{ fontWeight: 600 }}>{isAssistant ? window.I18N.t("settings.pane.ai", "AI Assistant") : approval.connectionId}</strong>
              <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", color: "var(--muted-fg)" }}>{approval.requester === "unverified:local" ? apt("approvals.notIdentified", "Not identified") : approval.requester}</span>
              <span style={{ color: "var(--muted-fg)", fontSize: 11.5 }}>{new Date(approval.expiresAt).toLocaleString(window.I18N.dateLocale())}</span>
              <div style={{ display: "flex", justifyContent: "flex-end", gap: 6 }}>
                <button type="button" disabled={busy} onClick={() => resolve(approval.id, "reject")} style={{ height: 28, padding: "0 10px", border: "1px solid var(--border)", borderRadius: 5, background: "white", cursor: busy ? "wait" : "pointer", font: "inherit", fontSize: 11.5 }}>{window.I18N.t("ui.approvals.reject", "Reject")}</button>
                <button type="button" disabled={busy} onClick={() => resolve(approval.id, "approve")} style={{ height: 28, padding: "0 10px", border: `1px solid ${approveBorder}`, borderRadius: 5, background: approveBg, color: "white", cursor: busy ? "wait" : "pointer", font: "inherit", fontSize: 11.5, fontWeight: 700 }}>{busy ? window.I18N.t("connectors.card.working", "Working…") : approveLabel}</button>
              </div>
              <details style={{ gridColumn: "1 / -1", marginTop: -3 }}>
                <summary style={{ display: "inline-block", cursor: "pointer", fontSize: 11.5, fontWeight: 600, color: "var(--muted-fg)" }}>{apt("approvals.scope", "View scope and parameters")}</summary>
                <pre style={{ margin: "8px 0 0", padding: 10, borderRadius: 6, overflowX: "auto", background: "var(--muted)", fontSize: 11.5 }}>{JSON.stringify(approval.input, null, 2)}</pre>
                <div style={{ color: "var(--muted-fg)", fontSize: 11, marginTop: 7 }}>{window.I18N.t("ui.approvals.fingerprint", "Request fingerprint:")} {approval.inputHash.slice(0, 12)}…</div>
              </details>
            </article>;
          })}
        </div>
      </div>}
    </section>
  );
}

function HumanApprovalDialog() {
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState("");
  const [status, setStatus] = useState(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const inputRef = useRef(null);
  const requestRef = useRef(null);
  const previousFocusRef = useRef(null);
  const t = (key, fallback, vars) => window.I18N?.t(key, fallback, vars) || fallback;

  const errorText = (error, fallback) => {
    if (error.code === "APPROVAL_PASSWORD_INCORRECT") return t("approvals.dialog.incorrect", "Incorrect approval password.");
    if (error.code === "APPROVAL_PASSWORD_THROTTLED") return t("approvals.dialog.throttled", "Too many attempts. Try again in {seconds} seconds.", { seconds: error.details?.retryAfterSeconds || 60 });
    if (error.code === "APPROVAL_PASSWORD_FILE_INVALID") return t("approvals.dialog.fileInvalid", "The approval password file is damaged. Set the password again with {command}.", { command: "node server/set-approval-password.js" });
    return error.message || fallback;
  };

  const close = useCallback((error = null) => {
    const request = requestRef.current;
    requestRef.current = null;
    setOpen(false);
    setPassword("");
    if (error) request?.reject(error); else request?.resolve(true);
    window.setTimeout(() => previousFocusRef.current?.focus?.(), 0);
  }, []);

  const openDialog = useCallback(() => new Promise((resolve, reject) => {
    previousFocusRef.current = document.activeElement;
    requestRef.current = { resolve, reject };
    setMessage("");
    setStatus(null);
    setOpen(true);
  }), []);

  useEffect(() => {
    window.__openHumanApprovalDialog = openDialog;
    return () => {
      if (window.__openHumanApprovalDialog === openDialog) delete window.__openHumanApprovalDialog;
    };
  }, [openDialog]);

  const loadStatus = useCallback(async () => {
    try {
      setStatus(await window.HQ_API.getApprovalStatus());
      setMessage("");
    } catch (error) {
      setMessage(errorText(error, t("approvals.dialog.statusFailed", "Could not read human approval status.")));
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    loadStatus();
    window.setTimeout(() => inputRef.current?.focus(), 0);
    const onKey = event => {
      if (event.key !== "Escape") return;
      // Captured first, so Escape does not also close whatever is underneath.
      event.stopPropagation();
      close(Object.assign(new Error("Approval cancelled."), { code: "APPROVAL_CANCELLED" }));
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open, close, loadStatus]);

  async function submit(event) {
    event.preventDefault();
    if (busy || !password) return;
    const value = password;
    setPassword("");
    setBusy(true);
    try {
      await window.HQ_API.unlockApproval(value);
      close();
    } catch (error) {
      if (error.code === "APPROVAL_PASSWORD_NOT_CONFIGURED") await loadStatus();
      else setMessage(errorText(error, t("approvals.dialog.unlockFailed", "Could not unlock human approval.")));
      window.setTimeout(() => inputRef.current?.focus(), 0);
    } finally { setBusy(false); }
  }

  if (!open) return null;
  return (
    <div style={{ position: "fixed", inset: 0, zIndex: 1300, display: "grid", placeItems: "center", padding: 20, background: "rgba(15,23,42,.48)" }}>
      <div role="dialog" aria-modal="true" aria-labelledby="human-approval-title" style={{ width: "min(430px, 100%)", border: "1px solid var(--border)", borderRadius: 10, background: "var(--surface)", boxShadow: "0 18px 50px -18px rgba(0,0,0,.5)", padding: 20 }}>
        <h2 id="human-approval-title" style={{ margin: 0, fontSize: 17, fontWeight: 650 }}>{t("approvals.dialog.title", "Human approval required")}</h2>
        <p style={{ margin: "8px 0 16px", color: "var(--muted-fg)", fontSize: 12.5 }}>{t("approvals.dialog.help", "Approving actions, sending assignments or messages to an agent, opening the terminal and exporting or restoring backups need the approval password. It stays valid for 15 minutes in this tab.")}</p>
        {status && !status.configured ? (
          <div style={{ padding: 12, borderRadius: 7, background: "var(--muted)", fontSize: 12.5 }}>
            <div>{t("approvals.dialog.notConfigured", "No approval password is configured on this server.")}</div>
            <code style={{ display: "block", marginTop: 8, overflowWrap: "anywhere" }}>{status.command}</code>
          </div>
        ) : (
          <form onSubmit={submit}>
            <label htmlFor="human-approval-password" style={{ display: "block", marginBottom: 5, fontSize: 11, fontWeight: 650, color: "var(--muted-fg)", textTransform: "uppercase", letterSpacing: .3 }}>{t("approvals.dialog.password", "Approval password")}</label>
            <input ref={inputRef} id="human-approval-password" type="password" autoComplete="off" value={password} onChange={event => setPassword(event.target.value)} style={{ width: "100%", height: 36, padding: "0 9px", border: "1px solid var(--border)", borderRadius: 6, font: "inherit" }} />
            <button type="submit" disabled={busy || !password} style={{ width: "100%", height: 36, marginTop: 10, cursor: busy || !password ? "default" : "pointer", opacity: busy || !password ? .6 : 1, border: 0, borderRadius: 6, background: "var(--accent)", color: "white", font: "inherit", fontWeight: 650 }}>{t("approvals.dialog.unlock", "Unlock and continue")}</button>
          </form>
        )}
        {message && <div role="alert" style={{ marginTop: 10, color: "var(--err)", fontSize: 12 }}>{message}</div>}
        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 14 }}>
          {status && !status.configured && <button type="button" onClick={loadStatus} style={{ height: 32, padding: "0 11px", border: "1px solid var(--border)", borderRadius: 6, background: "transparent", color: "var(--fg)", font: "inherit" }}>{t("approvals.dialog.retry", "Retry")}</button>}
          <button type="button" onClick={() => close(Object.assign(new Error("Approval cancelled."), { code: "APPROVAL_CANCELLED" }))} style={{ height: 32, padding: "0 11px", border: "1px solid var(--border)", borderRadius: 6, background: "transparent", color: "var(--fg)", font: "inherit" }}>{t("approvals.dialog.cancel", "Cancel")}</button>
        </div>
      </div>
    </div>
  );
}

window.ApprovalCenterView = ApprovalCenterView;
window.HumanApprovalDialog = HumanApprovalDialog;
