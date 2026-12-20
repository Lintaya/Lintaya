const assert = require("node:assert/strict");
const http = require("node:http");
const test = require("node:test");
const { createApp, requireAuth } = require("../app");
const { sendAppError } = require("../core/errors");
const { createScreenHub, registerScreenRoutes } = require("./screen");

const VIEWS = [{ id: "home", title: "Home" }, { id: "dashboard:d1", title: "Ops", type: "dashboard" }];

// A real server: the point of the route is a response that stays open.
async function setup(t) {
  const app = createApp({ token: "test-token" });
  registerScreenRoutes({ app, requireAuth, sendAppError, hub: createScreenHub({ ackTimeoutMs: 150 }) });
  const server = http.createServer(app);
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const base = `http://127.0.0.1:${server.address().port}`;

  const call = async (method, path, body, headers = {}) => {
    const res = await fetch(base + path, {
      method,
      headers: { authorization: "Bearer test-token", "content-type": "application/json", ...headers },
      body: body && JSON.stringify(body),
    });
    return { status: res.status, body: await res.json() };
  };
  const command = body => call("POST", "/api/screen/commands", body, { "x-actor": "mcp" });

  // Opens a tab. `status` is how it answers commands; null never answers.
  const openTab = async ({ views = VIEWS, status = "applied" } = {}) => {
    const controller = new AbortController();
    const res = await fetch(`${base}/api/screen/events`, { headers: { authorization: "Bearer test-token" }, signal: controller.signal });
    assert.match(res.headers.get("content-type"), /text\/event-stream/);
    const tab = { received: [], close: () => controller.abort() };
    const ready = new Promise(resolve => { tab.onHello = resolve; });
    (async () => {
      let buffer = "";
      for await (const chunk of res.body) {
        buffer += Buffer.from(chunk).toString("utf8");
        let end;
        while ((end = buffer.indexOf("\n\n")) !== -1) {
          const [, name, data] = buffer.slice(0, end).match(/^event: (.+)\ndata: (.+)$/) || [];
          buffer = buffer.slice(end + 2);
          if (name === "hello") { tab.id = JSON.parse(data).screenId; tab.onHello(); }
          if (name === "command") {
            const received = JSON.parse(data);
            tab.received.push(received);
            if (status) await call("POST", `/api/screen/commands/${received.id}/ack`, { screenId: tab.id, status });
          }
        }
      }
    })().catch(() => {});
    await ready;
    if (views) assert.equal((await call("POST", "/api/screen/state", { screenId: tab.id, views })).status, 200);
    return tab;
  };
  return { base, call, command, openTab };
}

test("every screen route needs the token, and a command needs an agent identity", async (t) => {
  const env = await setup(t);
  for (const [method, path] of [["GET", "/api/screen"], ["GET", "/api/screen/events"], ["POST", "/api/screen/state"], ["POST", "/api/screen/commands"], ["POST", "/api/screen/commands/x/ack"]]) {
    assert.equal((await fetch(env.base + path, { method })).status, 401, path);
  }
  assert.equal((await env.call("POST", "/api/screen/commands", { type: "refresh" })).status, 400);
});

test("without a visible screen the agent gets an error instead of a success", async (t) => {
  const env = await setup(t);
  assert.deepEqual((await env.call("GET", "/api/screen")).body, { connected: false, screens: 0, views: [] });
  assert.equal((await env.command({ type: "show", view: "home" })).status, 409);
  await env.openTab({ views: null }); // connected, but still loading
  assert.equal((await env.command({ type: "refresh" })).status, 409);
});

test("a command reaches the tab and returns what the tab did with it", async (t) => {
  const env = await setup(t);
  const tab = await env.openTab();
  const shown = await env.command({ type: "show", view: "dashboard:d1" });
  assert.deepEqual(shown, { status: 200, body: { type: "show", view: "dashboard:d1", status: "applied" } });
  assert.equal((await env.command({ type: "refresh" })).body.scope, "all");
  assert.deepEqual(tab.received.map(entry => entry.type), ["show", "refresh"]);

  await env.openTab({ status: "asked" });
  assert.equal((await env.command({ type: "show", view: "home" })).body.status, "asked");
});

test("only known views and the closed list of commands are accepted", async (t) => {
  const env = await setup(t);
  const tab = await env.openTab();
  assert.equal((await env.command({ type: "show", view: "nope" })).status, 404);
  assert.equal((await env.command({ type: "show" })).status, 400);
  assert.equal((await env.command({ type: "click", view: "home" })).status, 400);
  assert.equal((await env.command({ type: "refresh", scope: "passwords" })).status, 400);
  assert.equal(tab.received.length, 0);
});

test("only the tab focused last obeys", async (t) => {
  const env = await setup(t);
  const first = await env.openTab();
  const second = await env.openTab();
  await env.command({ type: "refresh" });
  await env.call("POST", "/api/screen/state", { screenId: first.id, focused: true });
  await env.command({ type: "refresh" });
  assert.deepEqual([first.received.length, second.received.length], [1, 1]);
});

test("a silent or closed tab is reported as no-answer", async (t) => {
  const env = await setup(t);
  const tab = await env.openTab({ status: null });
  assert.equal((await env.command({ type: "refresh" })).body.status, "no-answer");
  tab.close();
  for (let i = 0; i < 50 && (await env.call("GET", "/api/screen")).body.connected; i++) await new Promise(r => setTimeout(r, 10));
  assert.equal((await env.call("GET", "/api/screen")).body.connected, false);
});

test("one tab cannot answer for another", async (t) => {
  const env = await setup(t);
  const other = await env.openTab();
  const tab = await env.openTab({ status: null });
  const pending = env.command({ type: "refresh" });
  while (!tab.received.length) await new Promise(r => setTimeout(r, 5));
  const ack = await env.call("POST", `/api/screen/commands/${tab.received[0].id}/ack`, { screenId: other.id, status: "applied" });
  assert.equal(ack.status, 404);
  assert.equal((await pending).body.status, "no-answer");
});
