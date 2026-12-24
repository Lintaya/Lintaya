// The simulated agent: a fixed script, not an AI, and the bar says so. It goes
// through the same draft, activity and screen paths a real agent uses over MCP,
// so what the visitor sees is Lintaya's own Live build. It stops before
// creating anything: that decision is the visitor's.
const PAUSE_MS = 1500;
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const notify = (msg, kind) => window.dispatchEvent(new CustomEvent("toast", { detail: { msg, kind } }));

function script(L, suffix) {
  const name = (es, en) => L(es, en) + suffix;
  // Each Block goes to the last Board; the last step improves the last Block.
  const block = (title, extra) => work => ({ op: "block", board: work.boards.at(-1).id, title, ...extra });
  const live = (blockId, limit = 5) => ({ connectorId: "github", blockId, limit });
  return [
    { op: "start", replace: true, icon: "chart", title: name("Semana de acme", "acme's week") },
    { op: "board", layout: "columns", title: name("Entregas de la semana", "This week's deliveries") },
    block(name("Cambios por revisar", "Changes to review"), live("open-pull-requests")),
    block(name("Lo último que entró", "What just landed"), live("recent-commits")),
    { op: "board", layout: "columns", title: name("Lo que falta", "What is left") },
    block(name("Problemas abiertos", "Open problems"), live("open-issues")),
    block(name("Resumen", "Summary"), { format: "md", content: L("Reuniendo los datos…", "Gathering the data…") }),
    work => ({ op: "block", block: work.boards.at(-1).blocks.at(-1).id, content: L(
      "### Lo importante\n\n- **Pago en un solo paso** está listo para fusionar.\n- **orders-api** tiene una prueba que falla.\n- El **cupón duplicado** es lo más urgente.",
      "### What matters\n\n- **One-step checkout** is ready to merge.\n- **orders-api** has a failing test.\n- The **duplicate coupon** is the most urgent.") }),
  ];
}

function createAgent({ hub, L, titles }) {
  let running = false;
  const listeners = new Set();
  const setRunning = value => { running = value; listeners.forEach(listener => listener(value)); };

  async function call(path, body) {
    const response = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json", "X-Actor": "demo" }, body: JSON.stringify(body) });
    const answer = await response.json();
    if (!response.ok) throw new Error(answer.detail || answer.title);
    return answer;
  }

  async function run() {
    if (running) return;
    setRunning(true);
    const session = crypto.randomUUID(), client = L("Agente simulado", "Simulated agent");
    // One entry in Agents for each thing it does, as the MCP server reports them.
    const step = async (tool, title, work) => {
      const entry = { id: crypto.randomUUID(), session, client, tool, title };
      await call("/api/agent-activity", { ...entry, phase: "running" });
      try {
        const summary = await work();
        await call("/api/agent-activity", { ...entry, phase: "done", summary: summary || { key: "done", text: "" } });
      } catch (error) {
        const message = L("Se detuvo porque el borrador cambió", "It stopped because the draft changed");
        await call("/api/agent-activity", { ...entry, phase: "error", summary: { key: "error", text: message, vars: { message } } });
        throw new Error(message, { cause: error });
      }
    };
    try {
      await step("screen_show_view", "screen_show_view", async () => {
        // Screen control can be off in Settings. The work goes on all the same.
        try { await hub.command({ type: "show", view: "live-build" }); } catch { notify(L("Míralo en Builder → Construcción en vivo", "Watch it in Builder → Live build"), "ok"); }
      });
      const base = L("Semana de acme", "acme's week");
      const made = titles().filter(title => title.startsWith(base)).length;
      const ops = script(L, made ? ` ${made + 1}` : "");
      let work = null;
      const apply = async list => {
        for (const next of list) {
          await wait(PAUSE_MS);
          const op = typeof next === "function" ? next(work) : next;
          work = (await call("/api/builder/draft/ops", { ...op, client })).draft;
        }
      };
      await step("draft_board", L("Armar el borrador", "Put the draft together"), () => apply(ops.slice(0, -1)));
      await step("draft_block", L("Escribir el resumen", "Write the summary"), () => apply(ops.slice(-1)));
    } catch (error) {
      notify(error.message, "warn");
    } finally {
      setRunning(false);
    }
  }

  return { run, isRunning: () => running, onChange: listener => listeners.add(listener) };
}

module.exports = { createAgent };
