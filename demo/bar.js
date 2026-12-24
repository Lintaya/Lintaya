// The strip across the top: says this is a demo, starts the simulated agent and
// leads to the real installation. Plain DOM, because it lives outside the app.
const GUIDE = { es: "https://github.com/Lintaya/Lintaya/blob/main/SETUP.es.md", en: "https://github.com/Lintaya/Lintaya/blob/main/SETUP.md" };

function mountBar({ L, agent }) {
  const bar = document.createElement("header");
  bar.className = "demo-bar";
  const add = (tag, className) => { const node = document.createElement(tag); node.className = className; bar.append(node); return node; };
  const mark = add("strong", "demo-bar-mark"), text = add("span", "demo-bar-text"), watch = add("button", "demo-bar-watch"), install = add("a", "demo-bar-install");
  mark.textContent = "● DEMO";
  watch.type = "button";
  install.target = "_blank";
  install.rel = "noopener noreferrer";
  const draw = () => {
    bar.setAttribute("aria-label", L("Aviso del demo", "Demo notice"));
    text.textContent = L("Estás en el demo: los datos son de ejemplo y se borran al recargar.", "This is the demo: the data is made up and reloading clears it.");
    watch.textContent = agent.isRunning() ? L("Trabajando…", "Working…") : L("Ver a un agente trabajar", "Watch an agent work");
    watch.title = L("Es una simulación: sigue un guion y no usa IA", "This is a simulation: it follows a script and uses no AI");
    watch.disabled = agent.isRunning();
    install.textContent = L("Instalarlo en mi servidor", "Install it on my server");
    install.href = L(GUIDE.es, GUIDE.en);
  };
  watch.addEventListener("click", () => agent.run());
  agent.onChange(draw);
  window.addEventListener("hq:locale-changed", draw);
  draw();
  document.body.prepend(bar);
  // demo.css needs the height: the app's own menus open at the pointer.
  new ResizeObserver(() => document.documentElement.style.setProperty("--demo-bar", `${bar.offsetHeight}px`)).observe(bar);
}

module.exports = { mountBar };
