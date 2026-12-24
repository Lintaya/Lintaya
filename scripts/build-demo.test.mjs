// Builds the demo and starts it in a minimal window: what is published must
// boot, answer only the routes on its list, and hold nothing real.
//   node --test scripts/build-demo.test.mjs
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { extname, join, resolve } from "node:path";
import { after, test } from "node:test";
import vm from "node:vm";
import { buildDemo } from "./build-demo.mjs";

const root = resolve(import.meta.dirname, "..");
const folder = mkdtempSync(join(tmpdir(), "lintaya-demo-"));
after(() => rmSync(folder, { recursive: true, force: true }));
const { out, modules } = buildDemo(join(folder, "site"));
const files = readdirSync(out, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile()).map(entry => join(entry.parentPath, entry.name).slice(out.length + 1).replaceAll("\\", "/"));
const html = readFileSync(join(out, "index.html"), "utf8");

// The browser, reduced to what demo.js touches. Pauses last no time at all.
function open(locale) {
  const events = new EventTarget(), saved = new Map([["hq.locale", locale], ["left-over", "x"]]), nodes = [];
  const localStorage = { getItem: key => saved.get(key) ?? null, setItem: (key, value) => saved.set(key, value), clear: () => saved.clear() };
  const element = tag => ({ tag, listeners: {}, append() {}, setAttribute() {}, addEventListener(name, listener) { this.listeners[name] = listener; } });
  const window = {
    addEventListener: events.addEventListener.bind(events), dispatchEvent: events.dispatchEvent.bind(events), CustomEvent, EventTarget, localStorage,
    location: new URL("https://demo.example/"), crypto: { randomUUID }, structuredClone, URL, URLSearchParams, Headers, Request, Response, ReadableStream, TextEncoder, console,
    setTimeout: (run, ms) => setTimeout(run, ms > 1000 ? 0 : ms), clearTimeout, setInterval, clearInterval, ResizeObserver: class { observe() {} },
    fetch: () => { throw new Error("the demo tried to leave the page"); },
    I18N: { locale, getLocale() { return this.locale; }, setLocale(next) { this.locale = next; events.dispatchEvent(new CustomEvent("hq:locale-changed")); } },
    HQ_API: { setToken: token => localStorage.setItem("personal-hq.api-token", token), unlockApproval: async () => ({}) },
    document: { body: { prepend() {} }, createElement: tag => { const node = element(tag); nodes.push(node); return node; }, documentElement: { style: { setProperty() {} } } },
  };
  window.window = window;
  vm.runInNewContext(readFileSync(join(out, "demo.js"), "utf8"), window);
  const call = async (method, path, body, headers = {}) => {
    const response = await window.fetch(path.startsWith("http") ? path : `https://demo.example${path}`, { method, headers, body: body && JSON.stringify(body) });
    return { status: response.status, body: await response.json() };
  };
  return { window, saved, call, watch: nodes.find(node => node.tag === "button"), get: async path => { const answer = await call("GET", path); assert.equal(answer.status, 200, path); return answer.body; } };
}

test("publishes the app and nothing else", () => {
  assert.deepEqual(files.filter(file => !/^(?:index\.html|demo\.(?:js|css)|(?:LICENSE|NOTICE)\.txt|(?:app|vendor)\/[\w.-]+\.js|fonts\/[\w.-]+|assets\/(?:brand|agents|connectors)\/[\w.-]+|icons\/[\w.-]+)$/.test(file)), []);
  assert.deepEqual(modules.filter(id => /^server\/connectors/.test(id)), ["server/connectors/registry.js"], "the registry is a stand-in; no connector may come with it");
  assert.ok(!files.includes("sw.js") && !files.some(file => file.includes("babel")));
  for (const path of ["LICENSE.txt", "NOTICE.txt", "fonts/LICENSE.txt"]) assert.ok(files.includes(path), `${path} must be published`);
  assert.deepEqual(files.filter(file => !extname(file)), [], "a host would take it for a folder");
});

test("the page loads only its own files and forbids the rest", () => {
  assert.match(html, /http-equiv="Content-Security-Policy" content="default-src 'self'; script-src 'self';/);
  assert.match(html, /name="robots" content="noindex"/);
  assert.deepEqual([...html.matchAll(/<(?:script|link|img)[^>]+(?:src|href)="(?:https?:)?\/\/[^"]*"/g)].map(match => match[0]), []);
  assert.deepEqual([...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>/g)].map(match => match[0]), [], "the policy blocks inline scripts");
  for (const [, path] of html.matchAll(/<(?:script|link)[^>]+(?:src|href)="([^"?]+)/g)) assert.ok(files.includes(path), `${path} is missing`);
});

test("the sample data has no address, e-mail or link to anyone", () => {
  const source = readdirSync(join(root, "demo")).filter(name => extname(name) === ".js").map(name => readFileSync(join(root, "demo", name), "utf8")).join("\n");
  assert.deepEqual(source.match(/\b\d{1,3}(?:\.\d{1,3}){3}\b/g), null);
  assert.deepEqual(source.match(/[\w.+-]+@[\w-]+\.\w+/g), null);
  assert.deepEqual([...new Set(source.match(/https?:\/\/[^\s"'`)]+/g))].sort(), [
    "https://github.com/Lintaya/Lintaya/blob/main/SETUP.es.md", "https://github.com/Lintaya/Lintaya/blob/main/SETUP.md", "https://lintaya.com"]);
});

test("refuses everything that is not on its list", async () => {
  const { call, window } = open("en");
  for (const [method, path] of [["GET", "/api/vault/items"], ["POST", "/api/vault/unlock"], ["GET", "/api/ssh/sessions"], ["POST", "/api/backups/export"], ["GET", "/api/connectors/github/config"],
    ["POST", "/api/connectors/github/config"], ["DELETE", "/api/connectors/github"], ["POST", "/api/chat"], ["PUT", "/api/settings/builder"], ["GET", "/api/whatever"]]) {
    const { status, body } = await call(method, path, method === "GET" ? undefined : {});
    assert.deepEqual([status, body.code], [403, "DEMO_UNAVAILABLE"], `${method} ${path}`);
    assert.match(body.detail, /Not available in the demo/);
  }
  assert.equal(window.__demoRefused.length, 10);
});

test("an agent cannot approve, and a visitor's approval changes the sample", async () => {
  const { call, get } = open("en");
  const [{ id }] = await get("/api/approvals?status=pending");
  assert.equal((await call("POST", `/api/approvals/${id}/approve`, {}, { "X-Actor": "demo" })).status, 403);
  const pull = "/api/connectors/github/projects/acme%2Fstorefront/pull-requests/128";
  assert.equal((await get(pull)).state, "open");
  assert.equal((await call("POST", `/api/approvals/${id}/approve`, {})).status, 200);
  assert.equal((await get(pull)).state, "merged");
});

test("every view has data in both languages, and changing the language translates it", async () => {
  const demo = open("es");
  assert.ok(!demo.saved.has("left-over"), "a reload starts over");
  const project = "/api/connectors/github/projects/acme%2Fstorefront";
  const paths = ["/api/home/layout", "/api/home/blocks", "/api/home/custom-blocks", "/api/dashboards", "/api/module-pages", "/api/connectors", "/api/connectors/modules", "/api/connectors/status",
    "/api/containers", "/api/containers/logs?id=c3database", "/api/containers/inspect?id=c3database", "/api/tags", "/api/agent-activity", "/api/builder/draft", "/api/human-approval", "/api/about", `${project}/tree`,
    `${project}/file?path=README.md`, `${project}/pipelines`, `${project}/issues?state=open`, `${project}/issues/131`, "/api/connectors/github/commits/a41f09c2",
    ...["recent-commits", "recent-deployments", "open-pull-requests", "open-issues", "repos-overview"].map(id => `/api/connectors/github/blocks/${id}`)];
  for (const path of paths) await demo.get(path);
  const { jobs } = await demo.get(`${project}/pipelines/${(await demo.get(`${project}/pipelines`)).pipelines[0].id}/jobs`);
  assert.equal(jobs.length, 2, "each run lists only its own jobs");

  const mine = await demo.call("POST", "/api/home/custom-blocks", { kind: "content", title: "Mi bloque", format: "md", content: "hola" });
  assert.equal(mine.status, 200);
  const titles = async () => [...await demo.get("/api/dashboards"), ...await demo.get("/api/home/custom-blocks")].map(entry => entry.title);
  assert.ok((await titles()).includes("Lanzamiento de la tienda"));
  demo.window.I18N.setLocale("en");
  const translated = await titles();
  assert.ok(translated.includes("Store launch") && translated.includes("Welcome"));
  assert.ok(translated.includes("Mi bloque"), "what the visitor wrote stays as it is");
  for (const path of paths) await demo.get(path);
});

test("the simulated agent leaves a draft and the visitor creates it, twice", async () => {
  const demo = open("en");
  const run = async () => {
    demo.watch.listeners.click();
    for (let i = 0; i < 400 && (demo.watch.disabled || i === 0); i++) await new Promise(done => setTimeout(done, 5));
    const { draft } = await demo.get("/api/builder/draft");
    assert.equal(draft.boards.flatMap(board => board.blocks).length, 4);
    const steps = (await demo.get("/api/agent-activity")).steps;
    assert.ok(steps.every(step => step.phase === "done"), JSON.stringify(steps.map(step => [step.title, step.phase])));
    const { body } = await demo.call("POST", "/api/builder/draft/propose", { seq: draft.seq });
    assert.equal((await demo.call("POST", `/api/approvals/${body.approval.id}/approve`, {})).status, 200);
  };
  await run();
  assert.deepEqual((await demo.get("/api/dashboards")).map(entry => entry.title), ["Store launch", "acme's week"]);
  await run();
  assert.equal((await demo.get("/api/dashboards")).at(-1).title, "acme's week 2");
});
