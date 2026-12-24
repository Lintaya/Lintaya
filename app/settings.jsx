// Settings page — grouped navigation rail plus one pane per category.
const { useState, useEffect, useCallback, useRef } = React;
const st = (key, fallback, vars) => window.I18N?.t(key, fallback, vars) || fallback || key;

// Read from the shared registry in app.jsx, which owns the sidebar's routes.
// It must be read at render time, not module scope: app.jsx loads after this
// file. Maintaining a second copy here is what left Settings five entries
// behind the sidebar.
const navRoutes = () => window.NAV_ROUTES || [];
// Mismo registro compartido: los grupos del sidebar y su orden por defecto.
const navGroups = () => window.SIDEBAR_NAV_GROUPS || [];
const coreNavOrder = () => window.CORE_NAV_ORDER || {};

const ACCENT_OPTIONS = [
  { value: "#2563eb", label: "Blue" },
  { value: "#0891b2", label: "Cyan" },
  { value: "#7c3aed", label: "Violet" },
  { value: "#e07b00", label: "Orange" },
  { value: "#16a34a", label: "Green" },
  { value: "#dc2626", label: "Red" },
];

const FONT_OPTIONS = [
  { value: "geist",    label: "Geist", preview: "Geist / Geist Mono" },
  { value: "ibm",      label: "IBM Plex", preview: "IBM Plex Sans / Mono" },
  { value: "systemui", label: "System UI", preview: "system-ui / ui-monospace" },
];

// El rail de navegación no lleva iconos. Aquí vivía un `const ICONS` propio que
// nunca llegó a pintarse: todos los scripts text/babel comparten el ámbito
// global, y app.jsx —que carga después— declara otro `ICONS` con los iconos del
// menú lateral. Esa segunda declaración ganaba, así que ICONS[item.icon] solo
// encontraba claves que existían allí (como "builder") y el resto salía vacío.
// No volver a declarar un nombre global que ya use otro módulo.

// Mirrors the grouped rail of the desktop settings modal.
const NAV_GROUPS = [
  { id: "account", title: "Cuenta",     items: [
    { id: "profile",    label: "Perfil",       icon: "profile" },
    { id: "ai",         label: "Asistente IA",   icon: "ai" },
  ] },
  { id: "application", title: "Aplicación", items: [
    { id: "appearance", label: "Apariencia",   icon: "appearance" },
    { id: "language",   label: "Idioma / Language", icon: "language" },
    { id: "navigation", label: "Navegación",   icon: "navigation" },
    { id: "views",      label: "Vistas",       icon: "views" },
    { id: "builder",    label: "Builder",      icon: "builder" },
  ] },
  { id: "system", title: "Sistema",    items: [
    { id: "doctor", label: "Doctor", icon: "doctor" },
    { id: "sync",       label: "Sincronización", icon: "sync" },
    { id: "backup",     label: "Respaldos",      icon: "backup" },
  ] },
];

// Keep version/build information separate from editable application settings.
NAV_GROUPS.push({ id: "info", title: "Info", items: [{ id: "about", label: "Acerca de", icon: "about" }] });
// The public demo (demo/runtime.js) leaves out the panes that need a server.
NAV_GROUPS.forEach(group => { group.items = group.items.filter(item => !window.LINTAYA_DEMO?.hidden.includes(`settings:${item.id}`)); });
const ALL_PANES = NAV_GROUPS.flatMap(g => g.items);

function BuilderPane() {
  const [dynamicEnabled, setDynamicEnabled] = useState(false);
  const [baseUrl, setBaseUrl] = useState("");
  const [reachability, setReachability] = useState("public");
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState(null);
  useEffect(() => { Promise.all([window.HQ_API.request("/api/settings/builder"), window.HQ_API.request("/api/settings/qr-base-url")]).then(([builder, qr]) => { setDynamicEnabled(builder.qr?.dynamicEnabled === true); setBaseUrl(qr.baseUrl); setReachability(qr.baseUrlReachability); }).catch(e => setError(e.message)); }, []);
  const save = async () => { setSaved(false); setError(null); try { const builder = await window.HQ_API.request("/api/settings/builder", { method: "PUT", body: { qr: { dynamicEnabled } } }); const value = await window.HQ_API.request("/api/settings/qr-base-url", { method: "PUT", body: { baseUrl } }); setDynamicEnabled(builder.qr.dynamicEnabled); setBaseUrl(value.baseUrl); setReachability(value.baseUrlReachability); setSaved(true); } catch (e) { setError(e.message); } };
  const t = window.I18N.t;
  return <Section title={t("settings.builder.qrTitle", "QR options")} desc={t("settings.builder.qrDescription", "Control whether new QR blocks may use dynamic links and where those links point.")}><Row label={t("settings.builder.dynamicQr", "Allow dynamic QR codes")} desc={t("settings.builder.dynamicQrHelp", "When off, new QR blocks use static payloads only.")}><Toggle checked={dynamicEnabled} onChange={setDynamicEnabled} label={t("settings.builder.dynamicQr", "Allow dynamic QR codes")} /></Row><Row label={t("settings.qr.baseUrl", "Public base URL")} desc={t("settings.qr.baseUrlHelp", "Public origin that receives /r/:code scans.")} last><input value={baseUrl} onChange={e => setBaseUrl(e.target.value)} style={{ ...inputStyle, width: 300 }} /></Row>{dynamicEnabled && reachability === "private" && <div role="alert" style={{ padding: "10px 16px", color: "var(--warn)" }}>{t("settings.builder.localWarning", "This base URL points to localhost or a private network address. Printed codes will point there, so a phone elsewhere cannot open them. Use a public base URL.")}</div>}<Row label={t("settings.builder.actions", "Actions")} last><button type="button" onClick={save} style={{ height: 30, padding: "0 14px", borderRadius: 6, border: 0, cursor: "pointer", background: "var(--accent)", color: "white", fontSize: 12, fontWeight: 600, fontFamily: "inherit" }}>{t("settings.qr.save", "Save")}</button>{saved && <span role="status" style={{ marginLeft: 8 }}>{t("settings.saved", "Saved")}</span>}{error && <div role="alert">{error}</div>}</Row></Section>;
}

// ── Primitives ────────────────────────────────────────────────────────────────
function Section({ title, desc, children }) {
  return (
    <div style={{ marginBottom: 28 }}>
      {title && (
        <div style={{ marginBottom: 10 }}>
          <div style={{ fontSize: 13.5, fontWeight: 600 }}>{title}</div>
          {desc && <div style={{ fontSize: 11.5, color: "var(--muted-fg)", marginTop: 2 }}>{desc}</div>}
        </div>
      )}
      <div style={{ background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 10, overflow: "hidden" }}>
        {children}
      </div>
    </div>
  );
}

// El control no encoge y la etiqueta sí, así que en una pantalla estrecha el
// texto se partía en cuatro líneas contra un campo intacto. Con flexWrap el
// control baja de línea cuando ya no cabe y la etiqueta se queda con el ancho
// entero; donde hay sitio, se ve exactamente igual que antes.
function Row({ label, desc, children, last, indent = 0, leading = null }) {
  return (
    <div style={{
      display: "flex", alignItems: "center", justifyContent: "space-between",
      flexWrap: "wrap", padding: "13px 16px", paddingLeft: 16 + indent, gap: 16,
      borderBottom: last ? 0 : "1px solid var(--border)",
    }}>
      <div style={{ minWidth: 0, flex: "1 1 190px", display: "flex", alignItems: "center", gap: 8 }}>
        {leading}
        <div style={{ minWidth: 0 }}>
          <div style={{ fontSize: 13.5, fontWeight: 500, color: "var(--fg)" }}>{label}</div>
          {desc && <div style={{ fontSize: 11.5, color: "var(--muted-fg)", marginTop: 1 }}>{desc}</div>}
        </div>
      </div>
      <div style={{ flexShrink: 0 }}>{children}</div>
    </div>
  );
}

function Toggle({ checked, onChange, label = "Toggle option" }) {
  return (
    <button
      type="button"
      onClick={() => onChange(!checked)}
      role="switch"
      aria-checked={checked}
      aria-label={label}
      style={{
        width: 40, height: 22, borderRadius: 11, border: 0, cursor: "pointer",
        background: checked ? "var(--accent)" : "#d1d5db",
        position: "relative", transition: "background .15s", padding: 0,
      }}
    >
      <span style={{
        position: "absolute", top: 2, left: checked ? 20 : 2,
        width: 18, height: 18, borderRadius: 9, background: "white",
        boxShadow: "0 1px 3px rgba(0,0,0,.2)",
        transition: "left .15s",
        display: "block",
      }} />
    </button>
  );
}

const inputStyle = {
  height: 30, padding: "0 10px", fontSize: 12.5, border: "1px solid var(--border)",
  borderRadius: 6, outline: 0, background: "var(--surface)", color: "var(--fg)",
  fontFamily: "inherit", width: "100%",
};

function ChoiceRow({ options, value, onChange }) {
  return (
    <div style={{ display: "flex", gap: 6, flexWrap: "wrap", justifyContent: "flex-end" }}>
      {options.map(opt => (
        <button
          key={opt.value}
          onClick={() => onChange(opt.value)}
          style={{
            padding: "4px 10px", borderRadius: 5, fontSize: 11.5, fontWeight: 500, cursor: "pointer",
            border: `1px solid ${value === opt.value ? "var(--accent)" : "var(--border)"}`,
            background: value === opt.value ? "color-mix(in srgb, var(--accent) 10%, var(--surface))" : "var(--muted)",
            color: value === opt.value ? "var(--accent)" : "var(--fg)",
            fontFamily: "inherit",
          }}
        >{opt.label}</button>
      ))}
    </div>
  );
}

// A pane whose first load failed says so and can try again, instead of
// staying on "Loading…" with the error hidden.
function LoadFailed({ message, onRetry }) {
  return (
    <div role="alert" style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", fontSize: 12.5, color: "var(--err)" }}>
      <span>{st("settings.loadFailed", "Could not load these settings: {message}", { message: message || "?" })}</span>
      <button type="button" onClick={onRetry} style={{ height: 28, padding: "0 12px", borderRadius: 6, border: "1px solid var(--border)", background: "var(--surface)", color: "var(--fg)", fontSize: 12, fontWeight: 600, cursor: "pointer", fontFamily: "inherit" }}>{st("settings.retry", "Try again")}</button>
    </div>
  );
}

// ── Panes ─────────────────────────────────────────────────────────────────────
function ProfilePane({ tweaks, onSetTweak }) {
  const name = tweaks?.profileName ?? "Lintaya Demo";
  const role = tweaks?.profileRole ?? st("settings.profile.administrator", "Administrator");
  const initials = name.split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]).join("").toUpperCase() || "L";

  return (
    <>
      <Section title={st("settings.pane.profile", "Profile")} desc={st("settings.profile.description", "Shown at the bottom of the sidebar.")}>
        <div style={{ display: "flex", alignItems: "center", gap: 14, padding: 16, borderBottom: "1px solid var(--border)" }}>
          <div style={{
            width: 46, height: 46, borderRadius: 999, flexShrink: 0,
            background: "var(--accent)", color: "white",
            display: "flex", alignItems: "center", justifyContent: "center",
            fontSize: 16, fontWeight: 600, letterSpacing: 0.3,
          }}>{initials}</div>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 14, fontWeight: 600 }}>{name || "—"}</div>
            <div style={{ fontSize: 11.5, color: "var(--muted-fg)" }}>{role || "—"}</div>
          </div>
        </div>
        <Row label={st("settings.profile.name", "Name")} desc={st("settings.profile.nameHelp", "How the application identifies you")}>
          <input
            style={{ ...inputStyle, width: 220 }}
            value={name}
            onChange={e => onSetTweak("profileName", e.target.value)}
            placeholder={st("settings.profile.namePlaceholder", "Your name")}
          />
        </Row>
        <Row label={st("settings.profile.role", "Role")} desc={st("settings.profile.roleHelp", "Custom text below your name")} last>
          <input
            style={{ ...inputStyle, width: 220 }}
            value={role}
            onChange={e => onSetTweak("profileRole", e.target.value)}
            placeholder={st("settings.profile.administrator", "Administrator")}
          />
        </Row>
      </Section>

      <Section title={st("settings.profile.session", "Session")} desc={st("settings.profile.sessionHelp", "The token is stored only in this browser; the server never returns it.")}>
        <Row label={st("settings.profile.token", "API token")} desc={st("settings.profile.tokenHelp", "Sent as Authorization: Bearer with each request")} last>
          <button
            onClick={() => {
              if (!confirm(st("settings.profile.signOutConfirm", "Sign out of this browser? You will need to enter the token again."))) return;
              window.HQ_API.setToken("");
              if (window.HQ_API.hasStoredToken()) {
                // The browser kept the token despite being told to drop it.
                // Reloading would read it straight back and sign the user in
                // again right after telling them they were signed out.
                alert(st(
                  "settings.profile.signOutStuck",
                  "This browser would not let Lintaya delete the stored token. You are signed out here until the tab is closed — clear this site's data to sign out for good.",
                ));
                return;
              }
              location.reload();
            }}
            style={{
              height: 28, padding: "0 12px", borderRadius: 6, cursor: "pointer", fontFamily: "inherit",
              border: "1px solid color-mix(in srgb, var(--err) 35%, var(--border))",
              background: "var(--surface)", color: "var(--err)", fontSize: 12, fontWeight: 600,
            }}
          >{st("settings.profile.signOut", "Sign out")}</button>
        </Row>
      </Section>
    </>
  );
}

function AboutPane() {
  const [about, setAbout] = useState(null);
  const [error, setError] = useState("");
  useEffect(() => {
    window.HQ_API.request("/api/about").then(setAbout).catch(e => setError(e.message || st("settings.about.loadError", "Could not load the version")));
  }, []);
  if (error) return <div role="alert" style={{ fontSize: 12.5, color: "var(--err)" }}>{error}</div>;
  if (!about) return <div style={{ fontSize: 12.5, color: "var(--muted-fg)" }}>{st("settings.loading", "Loading…")}</div>;
  return (
    <>
      <Section title="Lintaya" desc={st("settings.about.description", "Information about this instance and its connection protocol.")}>
        <Row label={st("settings.about.version", "Version")} desc={st("settings.about.versionHelp", "Version of the code currently running")}>
          <code style={{ fontSize: 12, fontFamily: "var(--font-mono)", color: "var(--accent)" }}>{about.version || st("settings.about.unknown", "unknown")}</code>
        </Row>
        <Row label={st("settings.about.protocol", "Remote protocol")} desc={st("settings.about.protocolHelp", "Communication capabilities between instances")} last>
          <span style={{ fontSize: 12, color: "var(--muted-fg)" }}>{st("settings.about.readOnly", "A2A · initial read support")}</span>
        </Row>
      </Section>
      <Section title={st("settings.about.remote", "Remote connections")} desc={st("settings.about.remoteHelp", "Lintaya Remote shows the peer version when you run Test.")}>
        <div style={{ padding: "13px 16px", fontSize: 12.5, color: "var(--muted-fg)", lineHeight: 1.55 }}>
          {st("settings.about.remoteAdvice", "If the remote version does not match the expected version, update that installation before sending changes.")}
        </div>
      </Section>
    </>
  );
}

function AiPane() {
  const [state, setState] = useState(null);
  const [provider, setProvider] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [model, setModel] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [fetchedModels, setFetchedModels] = useState([]);
  const [modelsLoading, setModelsLoading] = useState(false);
  const [modelsErr, setModelsErr] = useState("");

  const load = useCallback(() => {
    setErr("");
    window.HQ_API.request("/api/settings/ai")
      .then(s => {
        setState(s);
        setProvider(s.provider || (s.presets?.[0]?.id ?? ""));
        setApiKey("");
        setBaseUrl(s.baseUrl || "");
        setModel(s.model || "");
        setUsername("");
        setPassword("");
        setFetchedModels([]);
        setModelsErr("");
      })
      .catch(e => setErr(e.message));
  }, []);
  useEffect(() => { load(); }, [load]);

  const preset = (state?.presets || []).find(p => p.id === provider);

  const pickProvider = (id) => {
    setProvider(id);
    const p = (state?.presets || []).find(x => x.id === id);
    setBaseUrl(p?.defaultBaseUrl ?? "");
    setModel(p?.defaultModel ?? "");
    setApiKey("");
    setUsername("");
    setPassword("");
    setErr("");
    setFetchedModels([]);
    setModelsErr("");
  };

  const fetchModels = async () => {
    setModelsLoading(true); setModelsErr("");
    try {
      const res = await window.HQ_API.request("/api/settings/ai/models", {
        method: "POST", body: { provider, baseUrl: baseUrl.trim(), apiKey: apiKey.trim() },
      });
      const list = res.models || [];
      setFetchedModels(list);
      if (!list.length) setModelsErr(st("settings.ai.noModels", "The server returned no models"));
    } catch (e) {
      setModelsErr(e.message || st("settings.ai.modelsError", "Could not list models"));
    } finally {
      setModelsLoading(false);
    }
  };

  const save = async () => {
    setBusy(true); setErr("");
    const body = { provider };
    if (preset?.needsKey) body.apiKey = apiKey.trim();
    if (preset?.needsBaseUrl) body.baseUrl = baseUrl.trim();
    if (model.trim()) body.model = model.trim();
    if (preset?.serverAuth) {
      if (username.trim()) body.username = username.trim();
      if (password.trim()) body.password = password.trim();
    }
    try {
      const next = await window.HQ_API.request("/api/settings/ai", { method: "POST", body });
      setState(next);
      setApiKey(""); setPassword("");
      window.dispatchEvent(new CustomEvent("toast", { detail: { msg: st("settings.ai.saved", "Settings saved"), kind: "ok" } }));
    } catch (e) { setErr(e.message || st("settings.ai.saveError", "Could not save settings")); }
    finally { setBusy(false); }
  };

  const remove = async () => {
    if (!confirm(st("settings.ai.removeConfirm", "Remove the assistant settings (key and provider)?"))) return;
    setBusy(true); setErr("");
    try {
      const next = await window.HQ_API.request("/api/settings/ai", { method: "DELETE" });
      setState(next);
      setProvider(next.presets?.[0]?.id ?? "");
      setApiKey(""); setBaseUrl(""); setModel(""); setUsername(""); setPassword("");
      setFetchedModels([]); setModelsErr("");
    } catch (e) { setErr(e.message); }
    finally { setBusy(false); }
  };

  if (!state && err) return <LoadFailed message={err} onRetry={load} />;
  if (!state) return <div style={{ fontSize: 12.5, color: "var(--muted-fg)" }}>{st("settings.loading", "Loading…")}</div>;

  const legacyActive = state.source !== "config" && state.configured;
  const viaEnv = state.source === "env";

  return (
    <Section title={st("settings.pane.ai", "AI Assistant")} desc={st("settings.ai.description", "Provider used by the Assistant module. Supports Anthropic, OpenAI, opencode, Ollama, or another OpenAI-compatible provider.")}>
      <Row label={st("settings.ai.status", "Status")} desc={state.configured
        ? (viaEnv ? st("settings.ai.serverConfig", "Using the server configuration (LiteLLM)") : legacyActive ? st("settings.ai.legacyConfig", "Using the previously saved Anthropic key") : st("settings.ai.resolved", "Using the {provider} configuration", { provider: state.label }))
        : st("settings.ai.unavailable", "Not configured — the Assistant will not respond")}>
        <span style={{
          fontSize: 10.5, fontWeight: 700, letterSpacing: 0.4, textTransform: "uppercase",
          padding: "3px 8px", borderRadius: 4, fontFamily: "var(--font-mono)",
          background: state.configured ? "color-mix(in srgb, var(--ok) 12%, transparent)" : "var(--muted)",
          color: state.configured ? "var(--ok)" : "var(--muted-fg)",
        }}>{state.configured ? (viaEnv ? st("settings.ai.server", "Server (LiteLLM)") : state.label || state.provider) : st("settings.ai.unconfigured", "Not configured")}</span>
      </Row>

      <Row label={st("settings.ai.provider", "Provider")} desc={st("settings.ai.providerHelp", "Service that generates Assistant responses")}>
        <select
          style={{ ...inputStyle, width: 220 }}
          value={provider}
          onChange={e => pickProvider(e.target.value)}
        >
          {(state.presets || []).map(p => (
            <option key={p.id} value={p.id}>{p.label}</option>
          ))}
        </select>
      </Row>

      {preset?.needsKey && (
        <Row label={st("settings.ai.key", "API key")} desc={state.apiKeyConfigured && state.source === "config" ? st("settings.ai.savedKey", "Saved: {hint}", { hint: state.keyHint }) : st("settings.ai.keyPrefix", "Must start with {prefix}", { prefix: preset.keyPrefix })}>
          <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
            <input
              type="password" style={{ ...inputStyle, width: 200 }} placeholder={preset.keyPlaceholder}
              value={apiKey} onChange={e => setApiKey(e.target.value)}
              autoComplete="off"
            />
          </div>
        </Row>
      )}

      {preset?.needsBaseUrl && (
        <Row label={st("settings.ai.baseUrl", "Base URL")} desc={st("settings.ai.baseUrlHelp", "API server address")}>
          <input
            type="text" style={{ ...inputStyle, width: 220 }} placeholder="http://127.0.0.1:4096"
            value={baseUrl} onChange={e => setBaseUrl(e.target.value)}
          />
        </Row>
      )}

      {(preset?.models?.length > 0 || preset?.needsBaseUrl) && (
        <Row label={st("settings.ai.model", "Model")} desc={
          preset.models.length ? st("settings.ai.modelHelp", "Model used by the Assistant")
          : preset.kind === "opencode" ? st("settings.ai.opencodeModelHelp", "Use provider/model (e.g. openai/gpt-4.1). Leave empty to use the server default")
          : st("settings.ai.customModelHelp", "Enter a model or find models available on the server")
        }>
          {preset.models.length > 0 ? (
            <select
              style={{ ...inputStyle, width: 220 }}
              value={model}
              onChange={e => setModel(e.target.value)}
            >
              {preset.models.map(m => (
                <option key={m.id} value={m.id}>{m.label} — {m.desc}</option>
              ))}
            </select>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                {fetchedModels.length > 0 ? (
                  <select style={{ ...inputStyle, width: 220 }} value={model} onChange={e => setModel(e.target.value)}>
                    <option value="">{st("settings.ai.chooseModel", "— choose a model —")}</option>
                    {fetchedModels.map(id => <option key={id} value={id}>{id}</option>)}
                  </select>
                ) : (
                  <input
                    type="text" style={{ ...inputStyle, width: 220 }} placeholder=""
                    value={model} onChange={e => setModel(e.target.value)}
                  />
                )}
                {preset.kind === "openai" && (
                  <button type="button" onClick={fetchModels} disabled={modelsLoading || !baseUrl.trim()}
                    style={{
                      height: 30, padding: "0 10px", borderRadius: 6, fontFamily: "inherit", fontSize: 11.5, flexShrink: 0,
                      border: "1px solid var(--border)", background: "var(--surface)", color: "var(--fg)",
                      cursor: modelsLoading || !baseUrl.trim() ? "not-allowed" : "pointer",
                      opacity: modelsLoading || !baseUrl.trim() ? 0.5 : 1,
                    }}>{modelsLoading ? st("settings.ai.searching", "Searching…") : st("settings.ai.findModels", "Find models")}</button>
                )}
              </div>
              {modelsErr && <span style={{ fontSize: 10.5, color: "var(--err)" }}>{modelsErr}</span>}
              {fetchedModels.length > 0 && (
                <button type="button" onClick={() => setFetchedModels([])}
                  style={{ alignSelf: "flex-start", fontSize: 10.5, color: "var(--muted-fg)", background: "none", border: 0, cursor: "pointer", padding: 0 }}>
                  {st("settings.ai.enterManually", "Enter manually")}
                </button>
              )}
            </div>
          )}
        </Row>
      )}

      {preset?.serverAuth && (
        <>
          <Row label={st("settings.ai.username", "Username")} desc={st("settings.ai.usernameHelp", "opencode server credentials (optional)")}>
            <input
              type="text" style={{ ...inputStyle, width: 220 }} placeholder="opencode"
              value={username} onChange={e => setUsername(e.target.value)}
              autoComplete="off"
            />
          </Row>
          <Row label={st("settings.ai.password", "Password")} desc={state.hasServerAuth && state.source === "config" ? st("settings.ai.credentialsSaved", "Credentials saved") : st("settings.ai.passwordHelp", "opencode server password (optional)")}>
            <PasswordField
              value={password} onChange={setPassword}
              visible={showPassword} onToggle={() => setShowPassword(v => !v)}
              autoComplete="new-password" placeholder="••••••••"
            />
          </Row>
        </>
      )}

      <Row label={st("settings.ai.actions", "Actions")} desc={st("settings.ai.actionsHelp", "Saving applies changes immediately")} last>
        <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
          <button onClick={save} disabled={busy}
            style={{
              height: 30, padding: "0 14px", borderRadius: 6, border: 0, cursor: busy ? "not-allowed" : "pointer",
              background: "var(--accent)", color: "white", fontSize: 12, fontWeight: 600, fontFamily: "inherit",
              opacity: busy ? 0.5 : 1,
            }}>{st("settings.ai.save", "Save")}</button>
          {state.configured && (
            <button onClick={remove} disabled={busy}
              style={{
                height: 30, padding: "0 12px", borderRadius: 6, cursor: "pointer", fontFamily: "inherit",
                border: "1px solid var(--border)", background: "var(--surface)", color: "var(--err)", fontSize: 12,
              }}>{st("settings.ai.remove", "Remove")}</button>
          )}
        </div>
      </Row>
      {err && (
        <div style={{ padding: "8px 16px", fontSize: 11.5, color: "var(--err)", borderTop: "1px solid var(--border)" }}>{err}</div>
      )}
    </Section>
  );
}

function AppearancePane({ tweaks, onSetTweak }) {
  return (
    <Section title={st("settings.pane.appearance", "Appearance")} desc={st("settings.appearance.description", "Applied immediately and remembered in this browser.")}>
      <Row label={st("settings.appearance.dark", "Dark mode")} desc={st("settings.appearance.darkHelp", "Light up the Lintaya lighthouse and enable the dark interface")}>
        <Toggle checked={!!tweaks?.dark} label={st("settings.appearance.dark", "Dark mode")} onChange={dark => onSetTweak("dark", dark)} />
      </Row>
      <Row label={st("settings.appearance.accent", "Accent color")} desc={st("settings.appearance.accentHelp", "Active states, buttons, and highlights")}>
        <div style={{ display: "flex", gap: 6 }}>
          {ACCENT_OPTIONS.map(opt => (
            <button
              key={opt.value} title={st(`settings.appearance.color.${opt.label.toLowerCase()}`, opt.label)} aria-label={st(`settings.appearance.color.${opt.label.toLowerCase()}`, opt.label)}
              onClick={() => onSetTweak("accent", opt.value)}
              style={{
                width: 22, height: 22, borderRadius: 999, border: "2px solid",
                borderColor: tweaks?.accent === opt.value ? "var(--fg)" : "transparent",
                background: opt.value, cursor: "pointer", padding: 0,
                boxShadow: tweaks?.accent === opt.value ? "0 0 0 1px white inset" : "none",
              }}
            />
          ))}
        </div>
      </Row>
      <Row label={st("settings.appearance.font", "Typography")} desc={st("settings.appearance.fontHelp", "Font family used throughout the application")}>
        <ChoiceRow options={FONT_OPTIONS} value={tweaks?.fontPair} onChange={v => onSetTweak("fontPair", v)} />
      </Row>
      <Row label={st("settings.appearance.sidebar", "Sidebar")} desc={st("settings.appearance.sidebarHelp", "Compact hides labels; spacious shows the full menu")} last>
        <ChoiceRow
          options={[{ value: "spacious", label: st("settings.appearance.spacious", "Spacious") }, { value: "compact", label: st("settings.appearance.compact", "Compact") }]}
          value={tweaks?.sidebarStyle}
          onChange={v => onSetTweak("sidebarStyle", v)}
        />
      </Row>
    </Section>
  );
}

function ReorderButton({ dir, disabled, onClick, label }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={label}
      aria-label={label}
      style={{
        width: 20, height: 15, display: "inline-flex", alignItems: "center", justifyContent: "center",
        border: "1px solid var(--border)", background: disabled ? "var(--muted)" : "var(--surface)",
        borderRadius: 4, cursor: disabled ? "default" : "pointer",
        color: disabled ? "var(--muted-fg)" : "var(--fg)", opacity: disabled ? 0.45 : 1,
        padding: 0, lineHeight: 1, fontSize: 9,
      }}
    >{dir === "up" ? "▲" : "▼"}</button>
  );
}

// Plegar un grupo en esta lista es solo comodidad para no recorrer 23 filas;
// no cambia nada de lo que se guarda, a diferencia del toggle de al lado.
function GroupDisclosure({ open, onClick, label }) {
  return (
    <button
      type="button" onClick={onClick} aria-expanded={open} aria-label={label} title={label}
      style={{
        width: 18, height: 18, flexShrink: 0, display: "inline-flex", alignItems: "center",
        justifyContent: "center", border: 0, background: "none", cursor: "pointer",
        color: "var(--muted-fg)", padding: 0,
        transform: open ? "rotate(90deg)" : "none", transition: "transform .15s ease",
      }}>
      <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M9 6l6 6-6 6"/></svg>
    </button>
  );
}

function NavigationPane({ hiddenRoutes, navOrderIds, onReorderNav, onToggleRoute }) {
  const locale = window.I18N.useLocale();
  const t = window.I18N.t;
  const all = navRoutes();
  const byId = Object.fromEntries(all.map(r => [r.id, r]));
  // Sin orden guardado el de referencia es CORE_NAV_ORDER, el mismo que pinta
  // el sidebar. Usar el orden de declaracion de NAV_ROUTES hacia que esta lista
  // contara una historia distinta de la del menu que dice configurar.
  const rank = coreNavOrder();
  const fallbackIds = all.map(r => r.id).sort((left, right) => (rank[left] ?? 200) - (rank[right] ?? 200));
  const saved = navOrderIds && navOrderIds.length ? navOrderIds : [];
  // Lo que no este en el orden guardado (una ruta anadida despues) se anexa en
  // vez de desaparecer en silencio.
  const ids = [...saved.filter(id => byId[id]), ...fallbackIds.filter(id => !saved.includes(id))];

  // Mismo arbol que arma el sidebar: el grupo ocupa la posicion de su hijo mas
  // alto y se lleva a los demas consigo.
  const [collapsed, setCollapsed] = useState([]);
  const groupOf = new Map();
  navGroups().forEach(g => g.children.forEach(id => groupOf.set(id, g)));
  const nodes = [];
  const placed = new Set();
  for (const id of ids) {
    const group = groupOf.get(id);
    if (!group) { nodes.push({ kind: "route", ids: [id] }); continue; }
    if (placed.has(group.id)) continue;
    placed.add(group.id);
    nodes.push({ kind: "group", group, ids: ids.filter(candidate => groupOf.get(candidate) === group) });
  }

  const commit = next => onReorderNav(next.flatMap(node => node.ids));
  // Un grupo se mueve como bloque, y su vecino puede ser otro bloque: se
  // intercambian nodos enteros, no ids sueltos.
  const moveNode = (index, direction) => {
    const to = index + direction;
    if (to < 0 || to >= nodes.length) return;
    const next = nodes.slice();
    [next[index], next[to]] = [next[to], next[index]];
    commit(next);
  };
  // Un hijo solo se mueve dentro de su grupo: sacarlo lo dejaria en un grupo al
  // que no pertenece segun SIDEBAR_NAV_GROUPS, y el sidebar lo devolveria igual.
  const moveChild = (nodeIndex, childIndex, direction) => {
    const node = nodes[nodeIndex];
    const to = childIndex + direction;
    if (to < 0 || to >= node.ids.length) return;
    const childIds = node.ids.slice();
    [childIds[childIndex], childIds[to]] = [childIds[to], childIds[childIndex]];
    const next = nodes.slice();
    next[nodeIndex] = { ...node, ids: childIds };
    commit(next);
  };

  const label = id => t(`nav.${id}.label`, id);
  const rows = [];
  nodes.forEach((node, nodeIndex) => {
    const first = nodeIndex === 0;
    const last = nodeIndex === nodes.length - 1;
    if (node.kind === "group") {
      const children = node.ids;
      const anyVisible = children.some(id => !hiddenRoutes.includes(id));
      rows.push({
        key: "group:" + node.group.id, indent: 0,
        label: label(node.group.id),
        desc: t("settings.navGroup", "", { count: children.length }),
        groupId: node.group.id,
        up: () => moveNode(nodeIndex, -1), down: () => moveNode(nodeIndex, 1),
        upOff: first, downOff: last,
        checked: anyVisible,
        onToggle: visible => children.forEach(id => onToggleRoute(id, visible)),
        name: label(node.group.id),
      });
      if (collapsed.includes(node.group.id)) return;
      children.forEach((id, childIndex) => rows.push({
        key: id, indent: 18, label: label(id), desc: t(`nav.${id}.desc`, ""),
        up: () => moveChild(nodeIndex, childIndex, -1), down: () => moveChild(nodeIndex, childIndex, 1),
        upOff: childIndex === 0, downOff: childIndex === children.length - 1,
        checked: !hiddenRoutes.includes(id),
        onToggle: visible => onToggleRoute(id, visible),
        name: label(id),
      }));
      return;
    }
    const id = node.ids[0];
    rows.push({
      key: id, indent: 0, label: label(id), desc: t(`nav.${id}.desc`, ""),
      up: () => moveNode(nodeIndex, -1), down: () => moveNode(nodeIndex, 1),
      upOff: first, downOff: last,
      checked: !hiddenRoutes.includes(id),
      onToggle: visible => onToggleRoute(id, visible),
      name: label(id),
    });
  });

  const hiddenCount = ids.filter(id => hiddenRoutes.includes(id)).length;
  return (
    <Section
      title={t("settings.sidebarLinks")}
      desc={hiddenCount ? t("settings.hidden", "", { count: hiddenCount, plural: hiddenCount === 1 ? "" : "s", total: ids.length }) : t("settings.visible", "", { count: ids.length })}
    >
      {rows.map((row, i) => (
        <Row key={row.key} label={row.label} desc={row.desc} indent={row.indent} last={i === rows.length - 1}
          leading={row.groupId ? (
            <GroupDisclosure
              open={!collapsed.includes(row.groupId)}
              onClick={() => setCollapsed(prev => prev.includes(row.groupId) ? prev.filter(x => x !== row.groupId) : [...prev, row.groupId])}
              label={t("settings.groupRows", "", { label: row.name })}
            />
          ) : null}>
          <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
            <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
              <ReorderButton dir="up" disabled={row.upOff} onClick={row.up} label={t("settings.moveUp", "", { label: row.name })} />
              <ReorderButton dir="down" disabled={row.downOff} onClick={row.down} label={t("settings.moveDown", "", { label: row.name })} />
            </div>
            <Toggle
              checked={row.checked}
              label={t("settings.show", "", { label: row.name })}
              onChange={row.onToggle}
            />
          </div>
        </Row>
      ))}
    </Section>
  );
}

// Which loader Live build shows in the zone being built.
function LiveBuildLoaderSection() {
  const [loader, setLoader] = window.useLiveBuildLoader ? window.useLiveBuildLoader() : ["agent", () => {}];
  const options = [
    { value: "agent", label: st("settings.loader.agent", "Each agent's own") },
    { value: "boat", label: st("settings.loader.boat", "Lintaya boat") },
    { value: "drawing", label: st("settings.loader.drawing", "Agent drawing") },
    { value: "lighthouse", label: st("settings.loader.lighthouse", "Lighthouse") },
  ];
  const samples = loader === "boat" || loader === "lighthouse" ? [""] : ["claude-code", "codex-mcp-client", "cursor"];
  return (
    <Section title={st("settings.loader.title", "Live build loader")} desc={st("settings.loader.description", "Shown in the zone being built while an agent works. Remembered in this browser.")}>
      <Row label={st("settings.loader.label", "Loader")} desc={st("settings.loader.help", "\"Each agent's own\" shows the Lintaya boat for Claude and its own drawing for other agents.")}>
        <ChoiceRow options={options} value={loader} onChange={setLoader} />
      </Row>
      <Row label={st("settings.loader.preview", "Preview")} last>
        <div style={{ display: "flex", gap: 18, alignItems: "center", minHeight: 74 }}>
          {window.AgentIcon && samples.map(client => <window.AgentIcon key={client || "any"} client={client} size={56} loader={loader} />)}
        </div>
      </Row>
    </Section>
  );
}

function ScreenControlSection() {
  const [enabled, setEnabled] = window.useScreenControlEnabled();
  return (
    <Section title={st("settings.screen.title", "Screen control")} desc={st("settings.screen.description", "What an agent connected over MCP can do on this screen. Remembered in this browser.")}>
      <Row label={st("settings.screen.allow", "Let an agent change the view")} desc={st("settings.screen.allowHelp", "It only opens views and refreshes lists. If you have work open, it asks first.")} last>
        <Toggle checked={enabled} label={st("settings.screen.allow", "Let an agent change the view")} onChange={setEnabled} />
      </Row>
    </Section>
  );
}

function ViewsPane({ tweaks, onSetTweak }) {
  return (
    <Section title={st("settings.views.title", "VM view")} desc={st("settings.views.description", "How the list is displayed when opened.")}>
      <Row label={st("settings.views.layout", "Default layout")} desc={st("settings.views.layoutHelp", "Table, cards, or compact grid")} last>
        <ChoiceRow
          options={[{ value: "table", label: st("settings.views.table", "Table") }, { value: "cards", label: st("settings.views.cards", "Cards") }, { value: "mini", label: st("settings.views.grid", "Grid") }]}
          value={tweaks?.vmDensity}
          onChange={v => onSetTweak("vmDensity", v)}
        />
      </Row>
    </Section>
  );
}

function LanguagePane() {
  const locale = window.I18N.useLocale();
  const t = window.I18N.t;
  return (
    <Section title={t("settings.languageTitle")} desc={t("settings.languageDesc")}>
      <Row label={t("settings.languageChoice")} desc="Español / English" last>
        <ChoiceRow
          options={[{ value: "es", label: "Español" }, { value: "en", label: "English" }]}
          value={locale}
          onChange={window.I18N.setLocale}
        />
      </Row>
    </Section>
  );
}

function SyncPane() {
  const [cfg, setCfg] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  const load = useCallback(() => {
    setErr("");
    window.HQ_API.request("/api/settings/auto-sync").then(setCfg).catch(e => setErr(e.message));
  }, []);
  useEffect(() => { load(); }, [load]);

  const save = async (patch) => {
    const next = { ...cfg, ...patch };
    setCfg(next);
    setBusy(true); setErr("");
    try {
      await window.HQ_API.request("/api/settings/auto-sync", {
        method: "POST",
        body: { enabled: next.enabled, fastMinutes: next.fastMinutes, slowMinutes: next.slowMinutes },
      });
    } catch (e) { setErr(e.message); load(); }
    finally { setBusy(false); }
  };

  if (!cfg && err) return <LoadFailed message={err} onRetry={load} />;
  if (!cfg) return <div style={{ fontSize: 12.5, color: "var(--muted-fg)" }}>{st("settings.loading", "Loading…")}</div>;

  const targets = cfg.targets || [];
  return (
    <>
      <Section title={st("settings.sync.title", "Automatic synchronization")} desc={st("settings.sync.description", "Runs on the server, not in this browser.")}>
        <Row label={st("settings.sync.enabled", "Enabled")} desc={st("settings.sync.enabledHelp", "When disabled, connectors only synchronize manually")}>
          <Toggle checked={!!cfg.enabled} label={st("settings.sync.title", "Automatic synchronization")} onChange={v => save({ enabled: v })} />
        </Row>
        <Row label={st("settings.sync.fast", "Fast interval")} desc={st("settings.sync.fastHelp", "Most connectors (1–180 min)")}>
          <input
            type="number" min="1" max="180" disabled={busy}
            style={{ ...inputStyle, width: 90, fontFamily: "var(--font-mono)" }}
            value={cfg.fastMinutes}
            onChange={e => setCfg({ ...cfg, fastMinutes: Number(e.target.value) })}
            onBlur={e => save({ fastMinutes: Math.min(180, Math.max(1, Number(e.target.value) || 5)) })}
          />
        </Row>
        <Row label={st("settings.sync.slow", "Slow interval")} desc={st("settings.sync.slowHelp", "vCenter, the heavier synchronization (1–360 min)")} last>
          <input
            type="number" min="1" max="360" disabled={busy}
            style={{ ...inputStyle, width: 90, fontFamily: "var(--font-mono)" }}
            value={cfg.slowMinutes}
            onChange={e => setCfg({ ...cfg, slowMinutes: Number(e.target.value) })}
            onBlur={e => save({ slowMinutes: Math.min(360, Math.max(1, Number(e.target.value) || 20)) })}
          />
        </Row>
      </Section>

      {targets.length > 0 && (
        <Section title={st("settings.sync.effective", "Effective interval per connector")} desc={st("settings.sync.effectiveHelp", "A connector can override its interval in its detail panel.")}>
          {targets.map((t, i) => (
            <Row key={t.id} label={t.id} desc={t.group === "slow" ? st("settings.sync.slowGroup", "Slow group") : st("settings.sync.fastGroup", "Fast group")} last={i === targets.length - 1}>
              <span style={{ fontSize: 11.5, fontFamily: "var(--font-mono)", color: "var(--muted-fg)" }}>
                {st("settings.sync.every", "every {minutes} min", { minutes: t.effectiveMinutes })}
                {cfg.overrides?.[t.id] != null && <b style={{ color: "var(--accent)", marginLeft: 6 }}>{st("settings.sync.custom", "custom")}</b>}
              </span>
            </Row>
          ))}
        </Section>
      )}
      {err && <div style={{ fontSize: 11.5, color: "var(--err)" }}>{err}</div>}
    </>
  );
}

const actionButton = (danger = false) => ({
  height: 30, padding: "0 12px", borderRadius: 6, cursor: "pointer", fontFamily: "inherit",
  border: `1px solid ${danger ? "color-mix(in srgb, var(--err) 45%, var(--border))" : "var(--accent)"}`,
  background: danger ? "var(--surface)" : "var(--accent)", color: danger ? "var(--err)" : "white",
  fontSize: 12, fontWeight: 600,
});

function PasswordField({ value, onChange, visible, onToggle, autoComplete, placeholder }) {
  const label = visible ? st("settings.password.hide", "Hide password") : st("settings.password.show", "Show password");
  return (
    <div style={{ display: "flex", width: 220 }}>
      <input
        type={visible ? "text" : "password"}
        autoComplete={autoComplete}
        value={value}
        onChange={e => onChange(e.target.value)}
        style={{ ...inputStyle, borderTopRightRadius: 0, borderBottomRightRadius: 0, borderRight: 0 }}
        placeholder={placeholder}
      />
      <button
        type="button"
        onClick={onToggle}
        aria-label={label}
        title={label}
        style={{
          width: 34, padding: 0, border: "1px solid var(--border)", borderLeft: 0,
          borderTopRightRadius: 6, borderBottomRightRadius: 6, background: "var(--surface)",
          color: "var(--muted-fg)", cursor: "pointer", display: "inline-flex", alignItems: "center", justifyContent: "center",
        }}
      >
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M2.5 12s3.5-6 9.5-6 9.5 6 9.5 6-3.5 6-9.5 6-9.5-6-9.5-6Z" />
          <circle cx="12" cy="12" r="2.8" />
          {visible && <path d="M4 4 20 20" />}
        </svg>
      </button>
    </div>
  );
}


function DoctorAttentionDot() {
  return <span role="img" aria-label={st("doctor.attention")} title={st("doctor.attention")} style={{ display: "inline-block", width: 7, height: 7, borderRadius: "50%", background: "var(--warn)", marginLeft: 5 }} />;
}
window.DoctorAttentionDot = DoctorAttentionDot;

const MIN_BUSY_MS = 600;

function DoctorPane({ doctorReport }) {
  const [versionCheck, setVersionCheck] = useState(false);
  const [report, setReport] = useState(doctorReport);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [copyState, setCopyState] = useState("");
  const mounted = useRef(true);
  const load = useCallback(async (manual = false) => {
    setBusy(true); setError(null);
    const startedAt = Date.now();
    try {
      const value = await window.HQ_API.request(manual ? "/api/doctor/run" : "/api/doctor", manual ? { method: "POST" } : {});
      if (!mounted.current) return;
      setReport(value);
      window.dispatchEvent(new CustomEvent("hq:doctor-report", { detail: value }));
    } catch (e) { if (mounted.current) setError(e.status === 404 ? "restart" : "failed"); }
    finally {
      // Una revisión completa tarda ~2s, pero una rápida terminaba antes de que
      // el estado de carga llegara a verse: parecía que el botón no hacía nada.
      // Se sostiene un mínimo para que el haz y el texto se perciban.
      const elapsed = Date.now() - startedAt;
      if (elapsed < MIN_BUSY_MS) await new Promise(done => window.setTimeout(done, MIN_BUSY_MS - elapsed));
      if (mounted.current) setBusy(false);
    }
  }, []);
  useEffect(() => { mounted.current = true; if (!doctorReport) load(); return () => { mounted.current = false; }; }, [load]);
  useEffect(() => { if (doctorReport) setReport(doctorReport); }, [doctorReport]);
  useEffect(() => {
    window.HQ_API.request("/api/settings/version-check")
      .then(value => { if (mounted.current) setVersionCheck(value?.enabled === true); })
      .catch(() => {}); // Un ajuste que no se pudo leer se queda apagado.
  }, []);
  // Al cambiarlo se vuelve a revisar: el Doctor ya puede decir algo distinto, y
  // esperar 15 minutos al siguiente ciclo parecería que el interruptor no hizo
  // nada.
  const setVersionCheckEnabled = async enabled => {
    setVersionCheck(enabled);
    try {
      await window.HQ_API.request("/api/settings/version-check", { method: "PUT", body: { enabled } });
      load(true);
    } catch { if (mounted.current) setVersionCheck(!enabled); }
  };
  // The first check starts a few seconds after the server does, and the shell
  // polls every few minutes: follow an unfinished check until it has a result.
  const unfinished = Boolean(report && (report.running || !report.checkedAt));
  useEffect(() => {
    if (!unfinished || busy || error) return;
    const timer = window.setTimeout(() => load(), 4000);
    return () => window.clearTimeout(timer);
  }, [unfinished, busy, error, report, load]);
  const copy = async command => {
    try { await navigator.clipboard.writeText(command); setCopyState("copied"); }
    catch { setCopyState("copyFailed"); }
  };
  // `busy` es esta petición; `report.running` es una revisión que arrancó el
  // servidor por su cuenta. Las dos se ven igual desde aquí.
  const checking = Boolean(busy || report?.running);
  const isConnector = c => c.id.startsWith("connector-");
  // One connection of a type needs no number; the second one onwards does.
  const connectorLabel = c => c.params.number > 1
    ? st("doctor.connector", "", { ...c.params, type: st("doctor.type." + c.params.type) })
    : st("doctor.type." + c.params.type);
  const offConnectors = (report?.checks || []).filter(c => isConnector(c) && c.status === "off");
  const rowsFor = group => (report?.checks || [])
    .filter(c => c.group === group && !offConnectors.includes(c))
    .sort((a, b) => priority[a.status] - priority[b.status]);
  const priority = { error: 0, warn: 1, ok: 2, off: 3 };
  return <>
    <Section title={st("settings.pane.doctor")} desc={st("doctor.description")}>
      <Row label={st("doctor.lastChecked")} desc={report?.checkedAt ? new Date(report.checkedAt).toLocaleString(window.I18N.getLocale?.()) : st("doctor.never")}>
        <button type="button" style={actionButton()} disabled={checking} aria-busy={checking} onClick={() => load(true)}>{st(checking ? "doctor.checking" : "doctor.run")}</button>
      </Row>
      {/* Apagado de fábrica: es lo único de Lintaya que sale a internet por su
          cuenta, y la descripción lo dice en vez de esconderlo. */}
      <Row label={st("doctor.versionCheck")} desc={st("doctor.versionCheckDescription")} last>
        <Toggle checked={versionCheck} label={st("doctor.versionCheck")} onChange={setVersionCheckEnabled} />
      </Row>
      {!report && !error && <div role="status" style={{ padding: 16 }}>{st("doctor.loading")}</div>}
      {error && <div role="alert" style={{ padding: 16 }}><p>{st("doctor." + error)}</p><button type="button" style={actionButton()} disabled={busy} onClick={() => load()}>{st("settings.retry")}</button></div>}
      {/* Mientras revisa, el resumen sigue mostrando las cuentas anteriores:
          atenuarlo dice que todavía no son las nuevas. */}
      {report && <div role="status" style={{ padding: 16, opacity: checking ? 0.45 : 1, transition: "opacity .15s" }}>{["ok", "warn", "error", "off"].map(status => st("doctor.status." + status) + ": " + report.summary[status]).join(" \u00b7 ")}</div>}
    </Section>
    {["programs", "modules", "lintaya"].map(group => <Section key={group} title={st("doctor.group." + group)}>
      {rowsFor(group).map((c, index, rows) => {
        const problem = c.status === "warn" || c.status === "error";
        const label = isConnector(c) ? connectorLabel(c) : st("doctor.name." + c.id);
        return <Row key={c.id} label={<>{label}{c.version && <span style={{ marginLeft: 8, fontWeight: 400 }}>{c.version}</span>}</>}
          leading={<span aria-hidden="true">{{ ok: "\u2713", warn: "\u26a0", error: "\u2715", off: "\u25cb" }[c.status]}</span>}
          desc={<><div>{st("doctor.status." + c.status)} {"\u00b7"} {st("doctor.code." + c.code, "", c.params)}</div>
            {c.usedBy?.length > 0 && <div>{st("doctor.usedBy", "", { modules: c.usedBy.map(id => st("doctor.use." + id)).join(", ") })}</div>}
            {problem && <div>{st("doctor.fix." + (c.code === "program_missing" ? c.id : c.code))}</div>}
            {problem && c.command && <code style={{ overflowWrap: "anywhere" }}>{c.command}</code>}</>}
          last={index === rows.length - 1 && !(group === "modules" && offConnectors.length)}>
          {problem && c.command && <button type="button" style={actionButton()} aria-label={st("doctor.copyFor", "", { name: label })} onClick={() => copy(c.command)}>{st("doctor.copy")}</button>}
        </Row>;
      })}
      {group === "modules" && offConnectors.length > 0 && <Row label={st("doctor.offConnectors")}
        leading={<span aria-hidden="true">{"\u25cb"}</span>} desc={offConnectors.map(connectorLabel).join(", ")} last />}
    </Section>)}
    {copyState && <p role="status">{st("doctor." + copyState)}</p>}
  </>;
}

function BackupPane() {
  const [exportPassword, setExportPassword] = useState("");
  const [importPassword, setImportPassword] = useState("");
  const [showExportPassword, setShowExportPassword] = useState(false);
  const [showImportPassword, setShowImportPassword] = useState(false);
  const [file, setFile] = useState(null);
  const [confirmation, setConfirmation] = useState("");
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  const fileInput = useRef(null);

  const exportData = async () => {
    if (exportPassword.length < 12) return setErr(st("settings.backup.passwordError", "Use a backup password of at least 12 characters."));
    setBusy("export"); setErr("");
    try {
      const { blob, filename } = await window.HQ_API.downloadBackup(exportPassword);
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url; link.download = filename; link.style.display = "none";
      document.body.appendChild(link); link.click(); link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setExportPassword("");
      window.dispatchEvent(new CustomEvent("toast", { detail: { msg: st("settings.backup.downloaded", "Encrypted backup downloaded"), kind: "ok" } }));
    } catch (e) { if (e.code !== "APPROVAL_CANCELLED") setErr(e.message || st("settings.backup.exportError", "Could not export the backup.")); }
    finally { setBusy(""); }
  };

  const importData = async () => {
    if (!file) return setErr(st("settings.backup.fileError", "Select a .lhq file."));
    if (importPassword.length < 12) return setErr(st("settings.backup.importPasswordError", "Enter the backup password (at least 12 characters)."));
    if (confirmation !== st("settings.backup.confirmWord", "RESTORE")) return setErr(st("settings.backup.confirmError", "Type RESTORE to confirm replacement."));
    if (!confirm(st("settings.backup.confirmPrompt", "Current data will be replaced and an encrypted recovery point will be created. The vault will be locked. Continue?"))) return;
    setBusy("import"); setErr("");
    try {
      const result = await window.HQ_API.importBackup(file, importPassword);
      setFile(null); setImportPassword(""); setConfirmation("");
      if (fileInput.current) fileInput.current.value = "";
      window.dispatchEvent(new CustomEvent("toast", { detail: { msg: st("settings.backup.restored", "Backup restored. Recovery point: {point}. Restart Lintaya.", { point: result.recoveryPoint }), kind: "ok" } }));
    } catch (e) { if (e.code !== "APPROVAL_CANCELLED") setErr(e.message || st("settings.backup.importError", "Could not restore the backup.")); }
    finally { setBusy(""); }
  };

  return (
    <>
      <Section title={st("settings.backup.title", "Encrypted backup")} desc={st("settings.backup.description", "Includes core data, connector configuration, and repository settings in a password-protected .lhq file.")}>
        <div style={{ padding: "14px 16px", fontSize: 11.5, color: "var(--muted-fg)", lineHeight: 1.5, borderBottom: "1px solid var(--border)" }}>
          {st("settings.backup.security", "Your backup password is not stored. Neither the master password nor the Bitwarden session is exported; the vault will be locked after restoring.")}
        </div>
        <Row label={st("settings.backup.password", "Backup password")} desc={st("settings.backup.passwordHelp", "At least 12 characters; store it separately from the file.")}>
          <PasswordField value={exportPassword} onChange={setExportPassword} visible={showExportPassword} onToggle={() => setShowExportPassword(v => !v)} autoComplete="new-password" placeholder={st("settings.backup.newPassword", "New password")} />
        </Row>
        <Row label={st("settings.backup.export", "Export")} desc={st("settings.backup.exportHelp", "Download an encrypted copy you can transfer to another computer.")} last>
          <button type="button" disabled={busy !== ""} onClick={exportData} style={{ ...actionButton(), opacity: busy ? .65 : 1 }}>
            {busy === "export" ? st("settings.backup.exporting", "Exporting…") : st("settings.backup.download", "Download .lhq")}
          </button>
        </Row>
      </Section>

      <Section title={st("settings.backup.restore", "Restore backup")} desc={st("settings.backup.restoreHelp", "Replaces current data. An encrypted recovery point is automatically created on this server first.")}>
        <Row label={st("settings.backup.file", ".lhq file")} desc={file ? file.name : st("settings.backup.fileHelp", "Select the encrypted backup you want to import.")}>
          <button type="button" disabled={busy !== ""} onClick={() => fileInput.current?.click()} style={actionButton()}>
            {st("settings.backup.selectFile", "Select file")}
          </button>
          <input ref={fileInput} type="file" accept=".lhq,application/vnd.lintaya.backup+json,application/octet-stream" style={{ display: "none" }} onChange={e => setFile(e.target.files?.[0] || null)} />
        </Row>
        <Row label={st("settings.backup.importPassword", "Backup password")} desc={st("settings.backup.importPasswordHelp", "The password used when exporting it.")}>
          <PasswordField value={importPassword} onChange={setImportPassword} visible={showImportPassword} onToggle={() => setShowImportPassword(v => !v)} autoComplete="current-password" placeholder={st("settings.backup.filePassword", "File password")} />
        </Row>
        <Row label={st("settings.backup.confirmation", "Confirmation")} desc={st("settings.backup.confirmationHelp", "Type RESTORE to enable this irreversible action.")} last>
          <input value={confirmation} onChange={e => setConfirmation(e.target.value)} style={{ ...inputStyle, width: 130, textTransform: "uppercase" }} placeholder={st("settings.backup.confirmWord", "RESTORE")} />
        </Row>
        <div style={{ paddingTop: 12, display: "flex", justifyContent: "flex-end" }}>
          <button type="button" disabled={busy !== ""} onClick={importData} style={{ ...actionButton(true), opacity: busy ? .65 : 1 }}>
            {busy === "import" ? st("settings.backup.restoring", "Restoring…") : st("settings.backup.restoreData", "Restore data")}
          </button>
        </div>
      </Section>
      {err && <div role="alert" style={{ fontSize: 11.5, color: "var(--err)" }}>{err}</div>}
    </>
  );
}

// ── Shell ─────────────────────────────────────────────────────────────────────
function SettingsView({ doctorReport, hiddenRoutes, onToggleRoute, navOrderIds, onReorderNav, tweaks, onSetTweak }) {
  const [pane, setPane] = useState("profile");
  const [query, setQuery] = useState("");
  // El rail medía 216 px fijos sin punto de corte, así que a 393 px se comía
  // casi todo el ancho y dejaba unos 110 px para los ajustes: cada etiqueta
  // partida en tres líneas y los campos pisándose. Debajo de 700 px se apila,
  // con el rail arriba y su propio scroll para no empujar el contenido fuera
  // de la pantalla. Mismo umbral que usan los editores de Board y Dashboard.
  const [mobile, setMobile] = useState(() => window.innerWidth < 700);
  useEffect(() => {
    const onResize = () => setMobile(window.innerWidth < 700);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  const locale = window.I18N.useLocale();
  const t = window.I18N.t;

  // Permite que otros módulos te lleven directo a un panel (p.ej. el Asistente
  // abre "ai" con el payload { pane: "ai" }).
  useEffect(() => {
    const openPane = e => {
      if (e.detail?.pane) setPane(e.detail.pane);
      setQuery("");
    };
    window.addEventListener("hq:open-settings-pane", openPane);
    return () => window.removeEventListener("hq:open-settings-pane", openPane);
  }, []);

  const q = query.trim().toLowerCase();
  const groups = NAV_GROUPS
    .map(g => ({ ...g, title: t(`settings.group.${g.id}`, g.title), items: g.items.map(i => ({ ...i, label: t(`settings.pane.${i.id}`, i.label) })).filter(i => !q || i.label.toLowerCase().includes(q) || t(`settings.group.${g.id}`, g.title).toLowerCase().includes(q)) }))
    .filter(g => g.items.length);

  // A search that filters the active pane out of view would otherwise leave the
  // right side showing something the rail no longer offers.
  const visible = groups.flatMap(g => g.items);
  const active = visible.some(i => i.id === pane) ? pane : (visible[0]?.id || pane);

  const paneProps = { hiddenRoutes, onToggleRoute, navOrderIds, onReorderNav, tweaks, onSetTweak };
  const PANES = {
    profile:    <ProfilePane {...paneProps} />,
    ai:         <AiPane />,
    appearance: <AppearancePane {...paneProps} />,
    language:   <LanguagePane />,
    navigation: <><NavigationPane {...paneProps} /><ScreenControlSection /></>,
    views:      <ViewsPane {...paneProps} />,
    sync:       <SyncPane />,
    builder:    <><BuilderPane /><LiveBuildLoaderSection /></>,
    backup:     <BackupPane />,
    doctor:     <DoctorPane doctorReport={doctorReport} />,
    about:      <AboutPane />,
  };
  const activeItem = visible.find(i => i.id === active) || ALL_PANES.find(i => i.id === active);

  return (
    <div style={{ display: "flex", flexDirection: mobile ? "column" : "row", height: "100%", minHeight: 0, alignItems: "stretch" }}>
      {/* Rail */}
      <div style={{
        ...(mobile
          ? { width: "100%", maxHeight: 190, borderBottom: "1px solid var(--border)" }
          : { width: 216, flexShrink: 0, borderRight: "1px solid var(--border)" }),
        padding: "16px 10px", overflow: "auto",
      }}>
        <input
          value={query}
          onChange={e => setQuery(e.target.value)}
          placeholder={st("settings.search", "Search")}
          aria-label={st("settings.searchLabel", "Search settings")}
          style={{ ...inputStyle, height: 30, marginBottom: 14 }}
        />
        {groups.map(group => (
          <div key={group.title} style={{ marginBottom: 14 }}>
            <div style={{
              fontSize: 10.5, fontWeight: 600, color: "var(--muted-fg)",
              padding: "0 8px", marginBottom: 4,
            }}>{group.title}</div>
            {group.items.map(item => {
              const on = item.id === active;
              return (
                <button
                  key={item.id}
                  onClick={() => setPane(item.id)}
                  aria-current={on ? "page" : undefined}
                  style={{
                    display: "flex", alignItems: "center", gap: 9, width: "100%",
                    padding: "7px 8px", marginBottom: 1, borderRadius: 6, border: 0,
                    background: on ? "var(--muted)" : "transparent",
                    color: on ? "var(--fg)" : "var(--muted-fg)",
                    fontWeight: on ? 600 : 500, fontSize: 12.5,
                    cursor: "pointer", textAlign: "left", fontFamily: "inherit",
                  }}
                >
                  <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{item.label}</span>{item.id === "doctor" && doctorReport?.attention && <DoctorAttentionDot />}
                </button>
              );
            })}
          </div>
        ))}
        {!groups.length && (
          <div style={{ fontSize: 11.5, color: "var(--muted-fg)", padding: "6px 8px" }}>{st("settings.noMatches", "No matches")}</div>
        )}
      </div>

      {/* Pane */}
      <div style={{ flex: 1, overflow: "auto", padding: "24px 28px", minWidth: 0 }}>
        <div style={{ maxWidth: 640 }}>
          <h1 style={{ fontSize: 20, fontWeight: 600, margin: "0 0 20px", letterSpacing: -0.2 }}>
            {activeItem?.label || t("nav.settings.label")}
          </h1>
          {PANES[active]}
        </div>
      </div>
    </div>
  );
}

window.SettingsView = SettingsView;
