// Sample data for the public demo: the fictional company "acme".
//
// Nothing here is real, and it has to stay that way (scripts/build-demo.test.mjs
// checks it): no addresses, e-mails, hosts or links to anyone's repositories.
// Every text goes through L(spanish, english), which also lets the runtime
// translate what it already stored when the visitor changes the language.
const english = new Map(), spanish = new Map();
const isSpanish = () => (window.I18N?.getLocale?.() ?? "es") === "es";
function L(es, en) {
  english.set(es, en); spanish.set(en, es);
  return isSpanish() ? es : en;
}
// A stored value in the current language: text the visitor wrote stays as it is.
function translate(value) {
  if (typeof value === "string") return (isSpanish() ? spanish : english).get(value) ?? value;
  if (Array.isArray(value)) return value.map(translate);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, translate(entry)]));
  return value;
}

const START = Date.now();
const ago = minutes => new Date(START - minutes * 60000).toISOString();
const HOUR = 60, DAY = 24 * 60;

// What the visitor changes in the sample GitHub, kept until the page reloads.
const state = { merged: new Set(), approved: new Set(), settings: new Map(), syncedAt: ago(4), collectedAt: START - 3 * 60000 };

// ── GitHub ───────────────────────────────────────────────────────────────────
const repo = (name, extra) => ({
  id: `acme/${name}`, name, path: `acme/${name}`, webUrl: null, cloneUrl: null, group: "acme",
  defaultBranch: "main", visibility: "private", stars: 0, fork: false, topics: [], openMRs: 0, ...extra,
});

function projects() {
  const open = pullRequests().filter(pr => pr.state === "open");
  return [
    repo("storefront", { description: L("Tienda en línea de acme", "acme's online store"), language: "TypeScript", visibility: "public", stars: 48,
      topics: ["shop", "web"], pipelineStatus: "success", lastActivityAt: ago(35), latestTag: { name: "v2.4.0", when: ago(3 * DAY) } }),
    repo("orders-api", { description: L("API de pedidos y pagos", "Orders and payments API"), language: "Go",
      topics: ["api"], pipelineStatus: "failed", lastActivityAt: ago(2 * HOUR), latestTag: { name: "v1.12.3", when: ago(6 * DAY) } }),
    repo("mobile-app", { description: L("App para clientes", "Customer app"), language: "Dart",
      topics: ["mobile"], pipelineStatus: "running", lastActivityAt: ago(5 * HOUR), latestTag: { name: "v0.9.1", when: ago(12 * DAY) } }),
    repo("infra", { description: L("Contenedores y despliegues", "Containers and deployments"), language: "HCL",
      topics: ["ops"], pipelineStatus: "success", lastActivityAt: ago(DAY + 3 * HOUR), latestTag: null }),
  ].map(project => {
    const last = commits().find(commit => commit.projectId === project.id);
    return { ...project, settings: state.settings.get(project.id) || { visible: true, pinned: false }, openMRs: open.filter(pr => pr.projectId === project.id).length,
      lastCommit: last && { sha: last.id, title: last.title, author: last.author, when: last.date } };
  });
}

function commits() {
  const row = (id, name, author, minutes, title, body, files) => ({ id, projectId: `acme/${name}`, projectName: name, author, date: ago(minutes), title, body, files, webUrl: null });
  return [
    row("a41f09c2", "storefront", "ana", 35, L("Mostrar el envío antes de pagar", "Show shipping before paying"),
      L("Muchos carritos se abandonaban al ver el coste al final.", "Many carts were abandoned when the cost showed up last."), [["src/cart/shipping.ts", 64, 8], ["src/cart/cart.tsx", 21, 5]]),
    row("7be2d310", "orders-api", "leo", 2 * HOUR, L("Reintentar los pagos que caducan", "Retry payments that time out"), "", [["payments/retry.go", 88, 12], ["payments/retry_test.go", 71, 0]]),
    row("c90d5e7f", "mobile-app", "mia", 5 * HOUR, L("Recordar el último pedido", "Remember the last order"), "", [["lib/orders/history.dart", 45, 3]]),
    row("12ab8f64", "storefront", "leo", 9 * HOUR, L("Comprimir las imágenes del catálogo", "Compress the catalog images"), "", [["scripts/images.ts", 38, 2]]),
    row("e5537c18", "infra", "ana", DAY + 3 * HOUR, L("Avisar cuando un contenedor se reinicia", "Alert when a container restarts"), "", [["alerts/containers.tf", 29, 0]]),
    row("90fce1b7", "orders-api", "mia", 2 * DAY, L("Ordenar los pedidos por fecha", "Sort orders by date"), "", [["orders/list.go", 11, 9]]),
    row("3d6a42ee", "storefront", "ana", 3 * DAY, L("Publicar la versión 2.4.0", "Release version 2.4.0"), "", [["README.md", 14, 0], ["package.json", 1, 1]]),
  ];
}

function pullRequests() {
  const check = (name, conclusion = "success") => ({ name, conclusion });
  const row = (number, name, author, minutes, title, body, extra) => {
    const id = `acme/${name}#${number}`, runs = extra.runs, files = extra.files;
    const approved = state.approved.has(id), merged = state.merged.has(id);
    return {
      id, number, projectId: `acme/${name}`, projectName: name, author, title, body, webUrl: null, draft: false, labels: [], targetBranch: "main",
      createdAt: ago(minutes + 2 * DAY), updatedAt: ago(minutes), comments: 2, requestedReviewers: [], mergeableState: "clean", ...extra,
      state: merged ? "merged" : extra.state || "open",
      reviews: [...(extra.reviews || []), ...(approved ? [{ author: "visitor", state: "APPROVED" }] : [])],
      files: files.map(([path, additions, deletions]) => ({ path, additions, deletions })),
      changedFiles: files.length, additions: files.reduce((n, f) => n + f[1], 0), deletions: files.reduce((n, f) => n + f[2], 0),
      commitCount: extra.commits.length,
      checks: { total: runs.length, runs, success: runs.filter(r => r.conclusion === "success").length, failed: runs.filter(r => r.conclusion === "failure").length, pending: runs.filter(r => r.conclusion === "pending").length },
    };
  };
  return [
    row(128, "storefront", "ana", 40, L("Pago en un solo paso", "One-step checkout"),
      L("Une envío y pago en la misma pantalla.\n\nProbado con tarjeta y con transferencia.", "Puts shipping and payment on the same screen.\n\nTested with card and bank transfer."),
      { sourceBranch: "one-step-checkout", runs: [check("build"), check("test"), check("lint")], reviews: [{ author: "leo", state: "APPROVED" }],
        commits: [{ sha: "a41f09c2", message: L("Mostrar el envío antes de pagar", "Show shipping before paying") }], files: [["src/cart/shipping.ts", 64, 8], ["src/cart/cart.tsx", 21, 5]] }),
    row(57, "orders-api", "leo", 2 * HOUR, L("Reintentar pagos caducados", "Retry timed-out payments"),
      L("Tres intentos, con más espera en cada uno.", "Three attempts, waiting longer each time."),
      { sourceBranch: "payment-retry", mergeableState: "unstable", requestedReviewers: ["ana"], runs: [check("build"), check("test", "failure")],
        commits: [{ sha: "7be2d310", message: L("Reintentar los pagos que caducan", "Retry payments that time out") }], files: [["payments/retry.go", 88, 12], ["payments/retry_test.go", 71, 0]] }),
    row(31, "mobile-app", "mia", 6 * HOUR, L("Repetir un pedido con un toque", "Repeat an order with one tap"), "",
      { sourceBranch: "repeat-order", draft: true, mergeableState: "blocked", runs: [check("build", "pending")],
        commits: [{ sha: "c90d5e7f", message: L("Recordar el último pedido", "Remember the last order") }], files: [["lib/orders/history.dart", 45, 3]] }),
    row(126, "storefront", "leo", DAY, L("Imágenes del catálogo más ligeras", "Lighter catalog images"), "",
      { sourceBranch: "lighter-images", state: "merged", runs: [check("build"), check("test")],
        commits: [{ sha: "12ab8f64", message: L("Comprimir las imágenes del catálogo", "Compress the catalog images") }], files: [["scripts/images.ts", 38, 2]] }),
  ];
}

function issues() {
  const row = (number, name, author, minutes, title, body, labels, comments = [], extra = {}) => ({
    id: `acme/${name}#${number}`, number, projectId: `acme/${name}`, projectName: name, author, title, body, labels, webUrl: null, state: "open",
    assignees: ["ana"], createdAt: ago(minutes + DAY), updatedAt: ago(minutes), comments: comments.length, commentCount: comments.length, conversation: comments, ...extra,
  });
  return [
    row(131, "storefront", "mia", 70, L("El cupón se aplica dos veces", "The coupon is applied twice"),
      L("Pasa al volver atrás desde el pago.", "It happens when going back from the payment screen."), ["bug"],
      [{ id: 1, author: "leo", createdAt: ago(80), body: L("Lo reproduzco. Lo miro hoy.", "I can reproduce it. Looking at it today.") }]),
    row(58, "orders-api", "ana", 3 * HOUR, L("Exportar los pedidos a CSV", "Export orders to CSV"), "", ["feature"]),
    row(33, "mobile-app", "leo", DAY, L("Modo oscuro", "Dark mode"), "", ["design"]),
    row(12, "infra", "mia", 2 * DAY, L("Revisar las copias de seguridad", "Review the backups"), "", ["ops"]),
    row(119, "storefront", "ana", 4 * DAY, L("El buscador ignora los acentos", "Search ignores accents"), "", ["bug"], [], { state: "closed", closedAt: ago(3 * DAY) }),
  ];
}

function deployments() {
  const row = (id, name, environment, status, user, minutes, sha) => ({ id, projectId: `acme/${name}`, projectName: name, environment, status, user, sha, createdAt: ago(minutes), finishedAt: ago(minutes - 2), webUrl: null });
  return [row(901, "storefront", "staging", "success", "ana", 50, "a41f09c2"), row(900, "orders-api", "staging", "failure", "leo", 3 * HOUR, "7be2d310"),
    row(899, "storefront", "production", "success", "ana", 3 * DAY, "3d6a42ee"), row(898, "infra", "production", "success", "mia", DAY + 2 * HOUR, "e5537c18")];
}

const FILES = {
  storefront: () => ({
    "README.md": L("# storefront\n\nLa tienda en línea de **acme**.\n\n```bash\nnpm ci\nnpm run dev\n```\n\n- `src/cart`: carrito y envío\n- `src/catalog`: productos\n",
      "# storefront\n\nThe online store of **acme**.\n\n```bash\nnpm ci\nnpm run dev\n```\n\n- `src/cart`: cart and shipping\n- `src/catalog`: products\n"),
    "package.json": '{\n  "name": "storefront",\n  "version": "2.4.0",\n  "scripts": {\n    "dev": "vite",\n    "test": "vitest"\n  }\n}\n',
    "src/cart/shipping.ts": "export function shippingCost(total: number): number {\n  if (total >= 50) return 0;\n  return 4.9;\n}\n",
    "src/cart/cart.tsx": 'import { shippingCost } from "./shipping";\n\nexport function Cart({ total }: { total: number }) {\n  return <p>{total + shippingCost(total)}</p>;\n}\n',
    "src/catalog/search.ts": "export const matches = (name: string, query: string) =>\n  name.toLowerCase().includes(query.toLowerCase());\n",
  }),
  "orders-api": () => ({
    "README.md": L("# orders-api\n\nGuarda los pedidos y cobra los pagos.\n", "# orders-api\n\nStores orders and charges payments.\n"),
    "main.go": 'package main\n\nfunc main() {\n\tserve(":8080")\n}\n',
    "payments/retry.go": "package payments\n\nconst maxAttempts = 3\n\nfunc shouldRetry(attempt int, err error) bool {\n\treturn err != nil && attempt < maxAttempts\n}\n",
  }),
  "mobile-app": () => ({
    "README.md": L("# mobile-app\n\nPedidos de acme desde el teléfono.\n", "# mobile-app\n\nacme orders from your phone.\n"),
    "lib/orders/history.dart": "class OrderHistory {\n  final List<String> ids = [];\n  String? get last => ids.isEmpty ? null : ids.last;\n}\n",
  }),
  infra: () => ({
    "README.md": L("# infra\n\nTodo lo que se despliega en acme.\n", "# infra\n\nEverything acme deploys.\n"),
    "compose.yml": "services:\n  storefront:\n    image: acme/storefront:2.4.0\n  orders-api:\n    image: acme/orders-api:1.12.3\n",
  }),
};
const filesOf = projectId => FILES[String(projectId).split("/")[1]]?.() || {};

function pipelines(projectId) {
  const status = projects().find(project => project.id === projectId)?.pipelineStatus || "success";
  const all = commits();
  return all.filter(commit => commit.projectId === projectId).map((commit, index) => ({
    id: 5000 + all.indexOf(commit), sha: commit.id, ref: "main", status: index ? "success" : status, author: commit.author, authorAvatar: null, when: commit.date, duration: "3m 12s",
  }));
}
function jobs(pipeline) {
  const row = (n, name, status, duration) => ({ id: pipeline.id * 10 + n, name, stage: name, status, duration });
  const last = pipeline.status;
  return [row(1, "build", "success", 74), row(2, "test", last === "failed" ? "failed" : last, last === "running" ? null : 118)];
}
const trace = job => [`$ npm run ${job.name}`, L("Preparando el entorno…", "Preparing the environment…"),
  job.status === "failed" ? L("Error: 1 prueba no pasó (reintento con espera)", "Error: 1 test failed (retry with backoff)")
    : job.status === "running" ? L("Ejecutando 214 pruebas…", "Running 214 tests…") : L("214 pruebas correctas", "214 tests passed")];

// ── Containers ───────────────────────────────────────────────────────────────
function containers() {
  const row = (id, name, image, host, cpuPct, memUsage, ports, running = true) => ({
    id, name, image, state: running ? "running" : "exited", status: running ? "Up 3 days" : "Exited (1) 2 hours ago",
    source: "portainer", endpointId: 1, vmName: host, cpuPct, memUsage, ports, collectedAt: state.collectedAt });
  return [
    row("c1storefront", "storefront", "acme/storefront:2.4.0", "acme-prod", "3.1%", "212MiB / 1GiB", ["443→8443"]),
    row("c2ordersapi", "orders-api", "acme/orders-api:1.12.3", "acme-prod", "7.4%", "148MiB / 512MiB", ["8080"]),
    row("c3database", "orders-db", "postgres:17", "acme-prod", "1.8%", "402MiB / 2GiB", ["5432"]),
    row("c4staging", "storefront-staging", "acme/storefront:main", "acme-staging", "0.6%", "96MiB / 512MiB", ["8443"]),
    row("c5worker", "email-worker", "acme/email-worker:0.8.2", "acme-staging", null, null, [], false),
  ];
}
const inspect = container => ({
  state: container.state, status: container.status, image: container.image, created: ago(3 * DAY), cmd: "/app/start", restartCount: container.state === "running" ? 0 : 4,
  restartPolicy: "unless-stopped", networks: [{ name: "acme", ip: null }], ports: container.ports, mounts: [], env: ["APP_ENV=demo"],
});
const logs = container => [L("Iniciando…", "Starting…"), `${container.name} ${container.image.split(":")[1]}`,
  container.state === "running" ? L("Listo. Atendiendo peticiones.", "Ready. Serving requests.") : L("Error: no hay conexión con el servidor de correo", "Error: no connection to the mail server"),
].map((line, index) => `${ago(3 * DAY - index)} ${line}`).join("\n");

// ── Connections ──────────────────────────────────────────────────────────────
const connectorBlocks = () => [
  ["recent-commits", "🔧", L("GitHub — últimos commits", "GitHub — latest commits")],
  ["recent-deployments", "🚀", L("GitHub — despliegues recientes", "GitHub — recent deployments")],
  ["open-pull-requests", "🔀", L("GitHub — pull requests abiertos", "GitHub — open pull requests")],
  ["open-issues", "🐞", L("GitHub — issues abiertos", "GitHub — open issues")],
  ["repos-overview", "📦", L("GitHub — mis repos", "GitHub — my repositories")],
].map(([blockId, icon, title]) => ({ id: `github.${blockId}`, connectorId: "github", blockId, title, icon, type: "list" }));

const statuses = () => ({
  github: { configured: true, status: "ok", latency: "120ms", lastSync: state.syncedAt, syncedAt: state.syncedAt, lastError: null, itemsSynced: projects().length + commits().length, projects: projects() },
  portainer: { configured: true, status: "ok", latency: "45ms", lastSync: state.syncedAt, syncedAt: state.syncedAt, lastError: null, itemsSynced: containers().length },
});
const connectors = () => [["github", "GitHub", "GH", "#24292f"], ["portainer", "Portainer", "PO", "#13bef9"]].map(([id, name, icon, color]) => ({
  id, type: id, connectorTypeId: id, name, displayName: name, kind: name, icon, color, tier: "community", enabled: true, configured: true, configurable: false, supportedHere: true,
  endpoint: "", feeds: [], interval: "", liveStatus: statuses()[id], blocks: connectorBlocks().filter(block => block.connectorId === id).map(block => ({ id: block.blockId, title: block.title, icon: block.icon, type: block.type })), modules: [],
}));
const modules = () => [
  { connectorId: "github", connectorName: "GitHub", moduleId: "repositories", label: "Repos GitHub", icon: "repos", component: "ReposView", navOrder: 91, coreRoute: "repos-github" },
  { connectorId: "portainer", connectorName: "Portainer", moduleId: "containers", label: L("Contenedores", "Containers"), icon: "containers", component: "ContainersView", navOrder: 45, coreRoute: "containers" },
].map(module => ({ ...module, connectorType: module.connectorId, route: `module:${module.connectorId}:${module.moduleId}`, configured: true, available: true, status: "ok" }));

// ── The workspace the visitor finds ──────────────────────────────────────────
// Made with the same functions the real app uses to create Blocks and Boards.
function seedWorkspace({ kvGet, kvSet, runWriteTool }) {
  const tool = (name, input) => runWriteTool(name, input, { kvGet, kvSet });
  for (const id of ["github", "portainer"]) kvSet(`connector-config-${id}`, { demo: true });
  tool("create_dashboard_bundle", {
    title: L("Lanzamiento de la tienda", "Store launch"), icon: "rocket",
    boards: [
      { title: L("Hoy", "Today"), layoutPreset: "columns", blocks: [
        { kind: "connector", title: L("Por revisar", "To review"), connectorId: "github", blockId: "open-pull-requests", limit: 10, zone: 1 },
        { kind: "content", title: L("Antes de lanzar", "Before launch"), format: "md", zone: 2, content: L(
          "- [x] Pago en un solo paso\n- [x] Fotos del catálogo\n- [ ] Corregir el cupón duplicado\n- [ ] Avisar a los clientes\n\n**Fecha prevista:** viernes",
          "- [x] One-step checkout\n- [x] Catalog photos\n- [ ] Fix the duplicate coupon\n- [ ] Tell the customers\n\n**Planned for:** Friday") },
      ] },
      { title: L("Despliegues", "Deployments"), layoutPreset: "single", blocks: [
        { kind: "connector", title: L("Últimos despliegues", "Latest deployments"), connectorId: "github", blockId: "recent-deployments", limit: 10, zone: 1 },
      ] },
    ],
  });
  const welcome = tool("create_content_block", { title: L("Te damos la bienvenida", "Welcome"), format: "md", content: L(
    "Este es el workspace de **acme**, una empresa inventada.\n\n1. Abre **Lanzamiento de la tienda** en el menú.\n2. Pulsa **Ver a un agente trabajar**, arriba.\n3. Crea tu propio bloque en **Builder → Blocks**.\n\nPrueba lo que quieras: al recargar, todo vuelve a empezar.",
    "This is the workspace of **acme**, a made-up company.\n\n1. Open **Store launch** in the menu.\n2. Press **Watch an agent work**, at the top.\n3. Create your own block in **Builder → Blocks**.\n\nTry anything: reload and it all starts over.") });
  const qr = tool("create_qr_block", { title: L("QR de lintaya.com", "lintaya.com QR"), contentType: "text", fields: { text: "https://lintaya.com" } });
  kvSet("home-layout", { left: [welcome.id, "github.open-pull-requests"], right: [qr.id, "github.recent-commits"] });
}

// Steps of an agent that worked here a while ago, for the Agents view.
const pastSteps = () => [
  ["list_connector_blocks", { key: "count", text: "5", vars: { count: 5 } }], ["list_boards", { key: "count", text: "2", vars: { count: 2 } }],
];
const pendingApproval = () => ({
  connectionId: "github", connectorTypeId: "github", actionId: "merge-pull-request", actionTitle: L("Fusionar storefront #128", "Merge storefront #128"),
  input: { project: "acme/storefront", number: 128, method: "squash" }, requester: "agent:demo",
});

module.exports = {
  L, translate, state, unavailable: () => L("No disponible en el demo. Instala Lintaya para usarlo.", "Not available in the demo. Install Lintaya to use it."),
  projects, commits, pullRequests, issues, deployments, filesOf, pipelines, jobs, trace, containers, inspect, logs,
  connectorBlocks, statuses, connectors, modules, seedWorkspace, pastSteps, pendingApproval,
};
