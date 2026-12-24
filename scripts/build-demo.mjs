// Builds the public demo into dist-demo/: static files, nothing to run on a
// server. The app is the real one, with its .jsx compiled ahead of time; /api is
// answered in the page by demo/runtime.js. Only what is listed here is copied.
//   node scripts/build-demo.mjs
import { cpSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, posix, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const root = resolve(import.meta.dirname, "..");
const read = path => readFileSync(join(root, path), "utf8");

// Stand-ins for what must not, or cannot, run in a browser. The registry is the
// one that would pull in every connector's code.
const STAND_INS = {
  "node:crypto": "exports.randomUUID = () => crypto.randomUUID();",
  "server/connectors/registry.js": 'exports.listConnectorBlocks = () => require("../../demo/fixtures.js").connectorBlocks();',
  "demo/version.js": () => `exports.VERSION = ${JSON.stringify(read("VERSION").trim())};`,
};
// Anything else that demo/ requires has to be added here on purpose.
const ALLOWED = /^(?:demo\/[a-z-]+|server\/core\/(?:errors|assistant-tools|builder-draft)|server\/routes\/(?:home|custom-blocks|module-pages|dashboards|tags|human-approval|approvals|agent-activity|builder-draft|screen)|app\/(?:zone-tree|qr-payload))\.js$/;

const CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; frame-src 'self' about: data: blob:; object-src 'none'; base-uri 'none'; form-action 'none'";

function bundle(entry) {
  const modules = new Map();
  const add = id => {
    if (modules.has(id)) return;
    const standIn = STAND_INS[id];
    if (standIn === undefined && !ALLOWED.test(id)) throw new Error(`The demo must not include ${id}`);
    modules.set(id, "");
    const source = typeof standIn === "function" ? standIn() : standIn ?? read(id);
    modules.set(id, source.replace(/\brequire\((["'])([^"']+)\1\)/g, (_, quote, name) => {
      let target = name.startsWith(".") ? posix.join(posix.dirname(id), name) : name;
      if (name.startsWith(".") && !target.endsWith(".js")) target += ".js";
      add(target);
      return `require(${JSON.stringify(target)})`;
    }));
  };
  add(entry);
  const body = [...modules].map(([id, source]) => `${JSON.stringify(id)}(module, exports, require) {\n${source}\n}`).join(",\n");
  return { ids: [...modules.keys()], code: `(() => {\nconst modules = {\n${body}\n}, cache = {};\nconst load = id => {\n  if (!cache[id]) { cache[id] = { exports: {} }; modules[id](cache[id], cache[id].exports, load); }\n  return cache[id].exports;\n};\nload(${JSON.stringify(entry)});\n})();\n` };
}

// A replacement that finds nothing means Lintaya.html changed: stop, do not publish.
function swap(html, pattern, value) {
  if (html.search(pattern) < 0) throw new Error(`Lintaya.html no longer has ${pattern}`);
  return html.replace(pattern, value);
}

export function buildDemo(out = join(root, "dist-demo")) {
  const Babel = createRequire(import.meta.url)(join(root, "vendor/babel.min.js"));
  rmSync(out, { recursive: true, force: true });
  const write = (path, content) => { mkdirSync(dirname(join(out, path)), { recursive: true }); writeFileSync(join(out, path), content); };
  const copy = (from, to = from) => cpSync(join(root, from), join(out, to), { recursive: true });

  const { ids, code } = bundle("demo/runtime.js");
  write("demo.js", code);

  let html = read("Lintaya.html");
  html = swap(html, /<!-- Registrar service worker -->\s*<script>[\s\S]*?<\/script>\s*/, "");
  html = swap(html, /<script src="vendor\/babel[^>]*><\/script>\s*/, "");
  html = swap(html, /<!-- Fonts -->(?:\s*<link [^>]*fonts\.[^>]*>)+/, '<link rel="stylesheet" href="demo.css" />');
  html = swap(html, /\s*<link rel="manifest"[^>]*>/, "");
  html = swap(html, /<meta charset="utf-8" \/>/, `<meta charset="utf-8" />\n<meta http-equiv="Content-Security-Policy" content="${CSP}" />\n<meta name="robots" content="noindex" />`);
  html = swap(html, /<title>[^<]*<\/title>/, "<title>Lintaya — Demo</title>");
  html = swap(html, /<script src="app\/i18n\.js[^>]*><\/script>/, tag => `${tag}\n<script src="demo.js"></script>`);
  html = swap(html, /<script type="text\/babel" src="(app\/[a-z-]+)\.jsx[^"]*"><\/script>/g, (_, name) => {
    write(`${name}.js`, Babel.transform(read(`${name}.jsx`), { presets: ["react", "env"], sourceType: "script" }).code);
    return `<script src="${name}.js"></script>`;
  });
  // The demo's rules have to win over the page's own, so they go last.
  html = swap(html, /<link rel="stylesheet" href="demo\.css" \/>/, "");
  html = swap(html, /<\/head>/, '<link rel="stylesheet" href="demo.css" />\n</head>');
  write("index.html", html);

  for (const [, path] of html.matchAll(/<script src="((?:vendor|app)\/[^"?]+)/g)) {
    try { readFileSync(join(out, path)); } catch { copy(path); }
  }
  copy("demo/demo.css", "demo.css");
  copy("demo/fonts", "fonts");
  for (const path of ["assets/brand", "assets/agents", "assets/connectors", "icons"]) copy(path);
  // Static hosts take a path with no extension for a folder.
  renameSync(join(out, "fonts/LICENSE"), join(out, "fonts/LICENSE.txt"));
  for (const path of ["LICENSE", "NOTICE"]) copy(path, `${path}.txt`);
  return { out, modules: ids };
}

if (import.meta.url === pathToFileURL(process.argv[1] || "").href) {
  const { out, modules } = buildDemo();
  console.log(`Demo: ${out}\n${modules.length} modules: ${modules.join(", ")}`);
}
