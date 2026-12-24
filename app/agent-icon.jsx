// Who is working: the name and the icon of an external agent, from the name its
// MCP client gives when it connects ("claude-code", "codex-mcp-client"...).
// The drawings are Lintaya's own, not the vendors' logos: a figure that recalls
// each agent over a row of blocks being laid. An unknown agent gets the robot.
// An agent with an `image` shows that picture instead, rocking like a boat.
// Which loader shows is a preference (Settings → Builder), kept in this browser.
(function () {
  const { useState, useEffect } = React;
  const LOADER_KEY = "hq.liveBuild.loader";
  const LOADER_EVENT = "hq:live-build-loader";
  // agent: each agent's own; boat / drawing / lighthouse: that one for every agent.
  const LOADERS = ["agent", "boat", "drawing", "lighthouse"];
  const BOAT = "assets/agents/claude-code.png";
  function getLoader() {
    try { const v = localStorage.getItem(LOADER_KEY); return LOADERS.includes(v) ? v : "agent"; } catch { return "agent"; }
  }
  function setLoader(value) {
    if (!LOADERS.includes(value)) return;
    try { localStorage.setItem(LOADER_KEY, value); } catch { /* this page only */ }
    window.dispatchEvent(new CustomEvent(LOADER_EVENT, { detail: { value } }));
  }
  function useLiveBuildLoader() {
    const [value, setValue] = useState(getLoader);
    useEffect(() => {
      const onChange = event => setValue(event.detail.value);
      window.addEventListener(LOADER_EVENT, onChange);
      return () => window.removeEventListener(LOADER_EVENT, onChange);
    }, []);
    return [value, setLoader];
  }

  // First match wins, against the lower-cased client name.
  const AGENTS = [
    { match: /claude-code/, name: "Claude Code", icon: "crab", color: "#d97757", image: BOAT },
    { match: /claude/, name: "Claude", icon: "crab", color: "#d97757", image: BOAT },
    { match: /codex|openai|chatgpt/, name: "Codex", icon: "prompt", color: "#10a37f" },
    { match: /cursor/, name: "Cursor", icon: "pointer", color: "#7c6cf2" },
    { match: /qoder/, name: "Qoder", icon: "robot", color: "#2ba471" },
    { match: /gemini/, name: "Gemini", icon: "spark", color: "#4285f4" },
    { match: /visual studio code|vscode|copilot/, name: "VS Code", icon: "brackets", color: "#0078d4" },
  ];
  const agentOf = client => AGENTS.find(agent => agent.match.test(String(client || "").toLowerCase()));

  const line = { fill: "none", stroke: "currentColor", strokeWidth: 3.4, strokeLinecap: "round", strokeLinejoin: "round" };
  const FIGURES = {
    // The pixel creature: a square body, two eyes, arms out and four legs.
    crab: (
      <g fill="currentColor" shapeRendering="crispEdges">
        <rect x="15" y="6" width="34" height="26" />
        <rect x="8" y="15" width="7" height="9" /><rect x="49" y="15" width="7" height="9" />
        {[17, 25, 35, 43].map((x, i) => (
          <rect key={x} className={i % 2 ? "agent-icon-leg-b" : "agent-icon-leg-a"} x={x} y="32" width="4" height="9" />
        ))}
        <g className="agent-icon-eyes" fill="#111"><rect x="22" y="13" width="4" height="5" /><rect x="38" y="13" width="4" height="5" /></g>
      </g>
    ),
    prompt: (
      <g {...line}>
        <rect x="12" y="7" width="40" height="31" rx="7" />
        <polyline points="21 16 28 22.5 21 29" />
        <line className="agent-icon-blink" x1="33" y1="29" x2="42" y2="29" />
      </g>
    ),
    pointer: <path className="agent-icon-nudge" d="M22 6 L46 23 L35 25.5 L41 37 L35 40 L29.5 28.5 L22 36 Z" fill="currentColor" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />,
    spark: <path className="agent-icon-turn" d="M32 3 C33.5 15 39 20.5 51 22 C39 23.5 33.5 29 32 41 C30.5 29 25 23.5 13 22 C25 20.5 30.5 15 32 3 Z" fill="currentColor" />,
    brackets: (
      <g {...line}>
        <polyline points="23 11 12 22 23 33" /><polyline points="41 11 52 22 41 33" />
        <line className="agent-icon-blink" x1="35" y1="10" x2="29" y2="34" />
      </g>
    ),
    robot: (
      <g {...line}>
        <rect x="14" y="13" width="36" height="26" rx="8" />
        <line x1="32" y1="13" x2="32" y2="7" /><circle cx="32" cy="5" r="1.6" fill="currentColor" />
        <g className="agent-icon-eyes" fill="currentColor" stroke="none"><circle cx="25" cy="26" r="3.2" /><circle cx="39" cy="26" r="3.2" /></g>
      </g>
    ),
  };

  // The lighthouse loader: the Lintaya mark, flashing.
  function Lighthouse({ size }) {
    const dark = document.documentElement.dataset.theme === "dark";
    return (
      <span className="agent-icon" aria-hidden="true" style={{ display: "inline-block", lineHeight: 0 }}>
        <style>{`
          @keyframes agentIconFlash { 0%, 100% { opacity: 1; filter: none; } 50% { opacity: .55; filter: drop-shadow(0 0 10px var(--accent)); } }
          .agent-icon-flash { animation: agentIconFlash 1.8s ease-in-out infinite; }
          @media (prefers-reduced-motion: reduce) { .agent-icon-flash { animation: none; } }
        `}</style>
        <img className="agent-icon-flash" src={`assets/brand/lintaya-mark-${dark ? "dark" : "light"}.png`} alt="" draggable="false" width={size} height={size} style={{ objectFit: "contain" }} />
      </span>
    );
  }

  // `loader` forces one loader (the Settings preview); otherwise the preference.
  function AgentIcon({ client, size = 64, loader }) {
    const [preferred] = useLiveBuildLoader();
    const mode = loader || preferred;
    if (mode === "lighthouse") return <Lighthouse size={size} />;
    const found = agentOf(client);
    const agent = mode === "boat" ? { ...found, image: BOAT } : mode === "drawing" && found ? { ...found, image: null } : found;
    if (agent?.image) {
      return (
        <span className="agent-icon" aria-hidden="true" style={{ display: "inline-block", lineHeight: 0 }}>
          <style>{`
            @keyframes agentIconRock { 0%, 100% { transform: rotate(-3deg) translateY(0); } 50% { transform: rotate(3deg) translateY(-3px); } }
            .agent-icon-rock { animation: agentIconRock 2.4s ease-in-out infinite; transform-origin: 50% 85%; }
            @media (prefers-reduced-motion: reduce) { .agent-icon-rock { animation: none; } }
          `}</style>
          <img className="agent-icon-rock" src={agent.image} alt="" draggable="false" width={Math.round(size * 1.6)} height={Math.round(size * 1.6 * 181 / 256)} />
        </span>
      );
    }
    return (
      <svg className="agent-icon" width={size} height={size} viewBox="0 0 64 64" aria-hidden="true" data-agent={agent?.icon || "robot"}
        style={{ color: agent?.color || "var(--accent)", overflow: "visible", flexShrink: 0 }}>
        <style>{`
          .agent-icon * { transform-box: fill-box; transform-origin: center; }
          @keyframes agentIconBlink { 0%, 49% { opacity: 1; } 50%, 100% { opacity: .1; } }
          @keyframes agentIconNudge { 50% { transform: translate(3px, 3px); } }
          @keyframes agentIconTurn { 50% { transform: scale(.78) rotate(45deg); } 100% { transform: rotate(90deg); } }
          @keyframes agentIconLeg { 50% { transform: translateY(-3px); } }
          .agent-icon-leg-a { animation: agentIconLeg .6s steps(2, jump-none) infinite; }
          .agent-icon-leg-b { animation: agentIconLeg .6s steps(2, jump-none) infinite .3s; }
          @keyframes agentIconEyes { 0%, 88%, 100% { transform: scaleY(1); } 94% { transform: scaleY(.1); } }
          @keyframes agentIconLay { 0% { opacity: 0; transform: translateY(-9px); } 18%, 82% { opacity: 1; transform: none; } 100% { opacity: 0; transform: none; } }
          .agent-icon-blink { animation: agentIconBlink 1s linear infinite; }
          .agent-icon-nudge { animation: agentIconNudge 1.2s ease-in-out infinite; }
          .agent-icon-turn { animation: agentIconTurn 2.4s ease-in-out infinite; }
          .agent-icon-eyes { animation: agentIconEyes 3s linear infinite; }
          .agent-icon-lay { animation: agentIconLay 2.4s ease-out infinite backwards; }
          @media (prefers-reduced-motion: reduce) { .agent-icon * { animation: none !important; } }
        `}</style>
        {FIGURES[agent?.icon || "robot"]}
        {[8, 25, 42].map((x, i) => (
          <rect key={x} className="agent-icon-lay" style={{ animationDelay: `${i * 0.3}s` }} x={x} y="49" width="14" height="10" rx="2.5" fill="currentColor" opacity=".85" />
        ))}
      </svg>
    );
  }

  window.AgentIcon = AgentIcon;
  window.useLiveBuildLoader = useLiveBuildLoader;
  window.agentName = client => agentOf(client)?.name || String(client || "").trim();
  // Nombre y color sin pasar por AgentIcon, que respeta la preferencia de
  // "loader" y puede dibujar el faro en lugar del agente. Una lista de quién
  // está trabajando necesita identidad, no la animación de carga.
  window.agentInfo = client => agentOf(client) || null;
})();
