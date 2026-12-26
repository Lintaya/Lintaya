(function () {
  const { useState, useEffect } = React;
  const priority = { blocked: 0, error: 1, working: 2 };
  const tint = { idle: "var(--ok)", done: "var(--ok)", working: "var(--accent)", blocked: "var(--warn)", error: "var(--err)" };
  const label = { idle: "free", done: "free", blocked: "blocked", working: "working", error: "error", unknown: "unknown" };

  function HerdrAgents() {
    window.I18N.useLocale();
    const t = window.I18N.t;
    const [data, setData] = useState(null);
    const [selected, setSelected] = useState(null);
    const close = React.useCallback(() => setSelected(null), []);
    useEffect(() => {
      if (window.LINTAYA_DEMO) return;
      let controller, timer;
      async function refresh() {
        if (document.hidden || controller) return;
        const request = new AbortController();
        controller = request;
        try {
          const result = await window.HQ_API.request("/api/connectors/herdr/agents", { signal: request.signal });
          if (!request.signal.aborted) setData(result);
        } catch {
          if (!request.signal.aborted) setData(old => old?.enabled ? { enabled: true, control: old.control, errorCode: "herdr.retry" } : null);
        } finally {
          if (!request.signal.aborted) {
            controller = null;
            timer = window.setTimeout(refresh, 5000);
          }
        }
      }
      function pause() {
        window.clearTimeout(timer);
        controller?.abort();
        controller = null;
      }
      function visibility() {
        pause();
        if (!document.hidden) refresh();
      }
      document.addEventListener("visibilitychange", visibility);
      refresh();
      return () => {
        document.removeEventListener("visibilitychange", visibility);
        pause();
      };
    }, []);

    const writable = data?.control?.enabled && data.control.local;
    useEffect(() => { if (!writable) close(); }, [writable, close]);
    if (!data?.enabled || window.LINTAYA_DEMO) return null;
    const agents = Array.isArray(data.agents) ? data.agents.filter(a => a && typeof a.client === "string") : [];
    agents.sort((a, b) => (priority[a.status] ?? 3) - (priority[b.status] ?? 3));
    const working = agents.filter(a => a.status === "working").length;
    return (
      <section aria-labelledby="herdr-heading" style={{ marginBottom: 20, minWidth: 0, overflowWrap: "anywhere" }}>
        <h2 id="herdr-heading" style={{ margin: 0, fontSize: 16 }}>{t("herdr.title")}</h2>
        {data.control?.enabled && !data.control.local && <p>{t("herdr.localOnly")}</p>}
        <p role="status" style={{ color: "var(--muted-fg)", fontSize: 13, margin: "4px 0 10px" }}>
          {data.errorCode ? t(data.errorCode, t("herdr.retry")) : !agents.length ? t("herdr.empty")
            : t("herdr.count", "", { count: agents.length, working })}
        </p>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(240px, 100%), 1fr))", gap: 10 }}>
          {agents.map((agent, i) => {
            const info = window.agentInfo?.(agent.client);
            const name = window.agentName?.(agent.client) || agent.client || t("agents.unknownClient");
            return (
              <article key={agent.address || i} style={{ minWidth: 0, padding: 12, background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 10, fontSize: 13 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 7, flexWrap: "wrap" }}>
                  <span aria-hidden="true" style={{ background: info?.color || "#64748b", borderRadius: "50%", width: 9, height: 9 }} />
                  <strong>{name}</strong>
                  {agent.name && <span>{agent.name}</span>}
                  <b style={{ marginLeft: "auto", padding: "2px 8px", borderRadius: 999, color: "var(--fg)", background: "color-mix(in srgb," + (tint[agent.status] || "var(--muted-fg)") + " 18%,var(--surface))" }}>
                    {t("herdr." + (label[agent.status] || "starting"))}
                  </b>
                </div>
                <div style={{ marginTop: 6, color: "var(--muted-fg)" }}>{agent.folder}</div>
                {agent.where && <div style={{ color: "var(--muted-fg)" }}>{t("herdr.tab", "", { where: agent.where })}</div>}
                {agent.status === "blocked" && <strong>{t("herdr.answer")}</strong>}
                {writable && !/^t[1-9][0-9a-z]{0,6}$/.test(agent.address) && <div style={{ marginTop: 8 }}>{t("herdr.elsewhere")}</div>}
                {writable && /^t[1-9][0-9a-z]{0,6}$/.test(agent.address) && (
                  <div style={{ marginTop: 8 }}>
                    <button type="button" style={{ padding: "5px 12px", borderRadius: 6, background: "var(--surface)", color: "var(--fg)", font: "inherit", border: "1px solid var(--border)", cursor: "pointer" }} aria-label={t("herdr.writeTo", "", { name: [name, agent.name, agent.address].filter(Boolean).join(" ") })}
                      onClick={e => setSelected({ agent, button: e.currentTarget })}>{t("herdr.write")}</button>
                  </div>
                )}
              </article>
            );
          })}
        </div>
        {writable && selected && <window.HerdrChat {...selected} onClose={close} />}
      </section>
    );
  }

  window.HerdrAgents = HerdrAgents;
})();
