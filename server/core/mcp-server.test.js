const assert = require("node:assert/strict");
const http = require("node:http");
const path = require("node:path");
const test = require("node:test");

const { Client } = require("@modelcontextprotocol/client");
const { StdioClientTransport } = require("@modelcontextprotocol/client/stdio");

function listen(server) {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.removeListener("error", reject);
      resolve(server.address().port);
    });
  });
}

function close(server) {
  return new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
}

test("MCP generated actions keep connector and action ids inside the connector route", async () => {
  const requests = [];
  const fakeServer = http.createServer((req, res) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => {
      requests.push({ method: req.method, path: req.url, body: Buffer.concat(chunks).toString("utf8") });
      if (req.method === "GET" && req.url === "/api/actions") {
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify([{
          connectorTypeId: "gitlab",
          id: "action.with-dots",
          title: "Test action",
          effect: "read",
          inputSchema: { type: "object", properties: {}, required: [] },
        }]));
        return;
      }
      if (req.method === "GET" && req.url === "/api/assistant/tools") {
        res.setHeader("Content-Type", "application/json");
        res.end("[]");
        return;
      }
      if (req.method === "POST" && req.url === "/api/agent-activity") {
        res.statusCode = 204;
        res.end();
        return;
      }
      if (req.method === "POST" && /^\/api\/connectors\/[^/]+\/actions\/[^/]+$/.test(req.url)) {
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify({ result: { ok: true } }));
        return;
      }
      res.statusCode = 404;
      res.end("not found");
    });
  });
  const port = await listen(fakeServer);
  let client;
  let transport;
  try {
    transport = new StdioClientTransport({
      command: process.execPath,
      args: [path.join(__dirname, "..", "mcp-server.js")],
      cwd: path.join(__dirname, ".."),
      env: {
        LINTAYA_API_URL: `http://127.0.0.1:${port}`,
        LINTAYA_TOKEN: "dummy-token",
      },
      stderr: "pipe",
    });
    client = new Client({ name: "mcp-security-test", version: "1.0.0" });
    await client.connect(transport);
    const listed = await client.listTools();
    const tool = listed.tools.find((entry) => entry.name === "gitlab_action.with-dots");
    assert.ok(tool);

    const traversalLike = await client.callTool({
      name: tool.name,
      arguments: { connectionId: "../home/custom-blocks?" },
    });
    assert.equal(traversalLike.isError, undefined);
    assert.equal(requests.some((request) => request.method === "POST" && request.path === "/api/home/custom-blocks?"), false);
    assert.equal(requests.some((request) => request.method === "POST"
      && request.path !== "/api/agent-activity"
      && !request.path.startsWith("/api/connectors/")), false);

    const invalid = await client.callTool({
      name: tool.name,
      arguments: { connectionId: ".." },
    });
    assert.equal(invalid.isError, true, JSON.stringify(invalid));
    assert.match(invalid.content[0].text, /Invalid API path segment/);

    const valid = await client.callTool({
      name: tool.name,
      arguments: { connectionId: "gitlab2" },
    });
    assert.equal(valid.isError, undefined);
    assert.equal(requests.some((request) => request.method === "POST"
      && request.path === "/api/connectors/gitlab2/actions/action.with-dots"), true);
  } finally {
    if (client) await client.close().catch(() => {});
    if (transport) await transport.close().catch(() => {});
    await close(fakeServer);
  }
});

test("MCP screen tools only report success when the screen applied the command", async () => {
  const commands = [];
  const outcomes = ["applied", "asked", "no-answer"];
  const fakeServer = http.createServer((req, res) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => {
      res.setHeader("Content-Type", "application/json");
      if (req.url === "/api/screen") {
        res.end(JSON.stringify({ connected: true, screens: 1, views: [{ id: "home", title: "Home", type: "module" }] }));
      } else if (req.url === "/api/screen/commands") {
        const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        commands.push({ actor: req.headers["x-actor"], ...body });
        res.end(JSON.stringify({ ...body, status: outcomes.shift() }));
      } else {
        res.end("[]");
      }
    });
  });
  const port = await listen(fakeServer);
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [path.join(__dirname, "..", "mcp-server.js")],
    cwd: path.join(__dirname, ".."),
    env: { LINTAYA_API_URL: `http://127.0.0.1:${port}`, LINTAYA_TOKEN: "dummy-token" },
    stderr: "pipe",
  });
  const client = new Client({ name: "mcp-screen-test", version: "1.0.0" });
  try {
    await client.connect(transport);
    const names = (await client.listTools()).tools.map((tool) => tool.name);
    for (const name of ["screen_list_views", "screen_show_view", "screen_refresh"]) assert.ok(names.includes(name), name);

    const views = await client.callTool({ name: "screen_list_views", arguments: {} });
    assert.match(views.content.at(-1).text, /"home"/);

    const applied = await client.callTool({ name: "screen_show_view", arguments: { view: "home" } });
    assert.equal(applied.isError, undefined);
    const asked = await client.callTool({ name: "screen_show_view", arguments: { view: "home" } });
    assert.match(asked.content.at(-1).text, /not changed yet/);
    const silent = await client.callTool({ name: "screen_refresh", arguments: { scope: "boards" } });
    assert.equal(silent.isError, true);
    assert.deepEqual(commands, [
      { actor: "mcp", type: "show", view: "home" },
      { actor: "mcp", type: "show", view: "home" },
      { actor: "mcp", type: "refresh", scope: "boards" },
    ]);
  } finally {
    await client.close().catch(() => {});
    await close(fakeServer);
  }
});

test("MCP draft tools send one step each, and starting a draft opens it on screen", async () => {
  const sent = [];
  const draft = { title: "D", approval: null, steps: [{ seq: 1, op: "start" }], boards: [
    { id: "board-1", title: "B", layout: "single", blocks: [{ id: "block-2", title: "K", zone: 1, kind: "content", content: "long text" }] },
  ] };
  const fakeServer = http.createServer((req, res) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => {
      res.setHeader("Content-Type", "application/json");
      if (req.method === "POST" && req.url !== "/api/agent-activity") sent.push([req.url, JSON.parse(Buffer.concat(chunks).toString("utf8"))]);
      if (req.url === "/api/screen/commands") {
        res.statusCode = 409;
        res.end(JSON.stringify({ error: "No visible tab" }));
      } else if (req.url.startsWith("/api/builder/draft")) res.end(JSON.stringify({ draft }));
      else if (req.url === "/api/home/blocks") res.end(JSON.stringify([{ connectorId: "github", connectorName: "GitHub", blockId: "open-issues", title: "Issues" }]));
      else if (req.url === "/api/connectors/status") res.end(JSON.stringify({ github: { projects: [{ id: "me/app", path: "me/app" }] } }));
      else res.end("[]");
    });
  });
  const port = await listen(fakeServer);
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [path.join(__dirname, "..", "mcp-server.js")],
    cwd: path.join(__dirname, ".."),
    env: { LINTAYA_API_URL: `http://127.0.0.1:${port}`, LINTAYA_TOKEN: "dummy-token" },
    stderr: "pipe",
  });
  const client = new Client({ name: "mcp-draft-test", version: "1.0.0" });
  try {
    await client.connect(transport);
    await client.listTools();
    const read = (result) => JSON.parse(result.content.at(-1).text);

    const sources = read(await client.callTool({ name: "draft_sources", arguments: {} }));
    assert.deepEqual(sources.connections[0].scopes, [{ id: "me/app", name: "me/app" }]);

    const started = await client.callTool({ name: "draft_start", arguments: { title: "D" } });
    assert.equal(started.isError, undefined, "no visible tab does not undo the draft");
    await client.callTool({ name: "draft_remove", arguments: { block: "block-2", op: "start" } });
    assert.deepEqual(sent, [
      ["/api/builder/draft/ops", { title: "D", op: "start", client: "mcp-draft-test" }],
      ["/api/screen/commands", { type: "show", view: "live-build" }],
      ["/api/builder/draft/ops", { block: "block-2", op: "remove", client: "mcp-draft-test" }],
    ]);

    const brief = read(await client.callTool({ name: "draft_get", arguments: {} }));
    assert.equal(brief.boards[0].blocks[0].content, undefined);
    const full = read(await client.callTool({ name: "draft_get", arguments: { includeContent: true } }));
    assert.equal(full.boards[0].blocks[0].content, "long text");
  } finally {
    await client.close().catch(() => {});
    await close(fakeServer);
  }
});

test("MCP serves the 2026-07-28 protocol and still names the agent in the activity feed", async () => {
  const activity = [];
  const fakeServer = http.createServer((req, res) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => {
      res.setHeader("Content-Type", "application/json");
      if (req.url === "/api/agent-activity") activity.push(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      if (req.url === "/api/screen") res.end(JSON.stringify({ connected: true, screens: 1, views: [] }));
      else res.end("[]");
    });
  });
  const port = await listen(fakeServer);
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [path.join(__dirname, "..", "mcp-server.js")],
    cwd: path.join(__dirname, ".."),
    env: { LINTAYA_API_URL: `http://127.0.0.1:${port}`, LINTAYA_TOKEN: "dummy-token" },
    stderr: "pipe",
  });
  const client = new Client(
    { name: "mcp-modern-test", version: "1.0.0" },
    { versionNegotiation: { mode: { pin: "2026-07-28" } } }
  );
  try {
    await client.connect(transport);
    assert.equal(client.getNegotiatedProtocolVersion(), "2026-07-28");
    assert.ok((await client.listTools()).tools.some((tool) => tool.name === "screen_list_views"));
    const views = await client.callTool({ name: "screen_list_views", arguments: {} });
    assert.equal(views.isError, undefined);
    assert.deepEqual(activity.map((step) => [step.client, step.phase]), [["mcp-modern-test", "running"], ["mcp-modern-test", "done"]]);
  } finally {
    await client.close().catch(() => {});
    await close(fakeServer);
  }
});

test("MCP assignment tools carry the agent's session and never offer the person's side", async () => {
  const requests = [];
  let taken = { assignment: null, held: false, paused: true };
  const published = [];
  const events = [{ type: "created", text: null }, { type: "question", text: "Which branch?" }, { type: "answer", text: "main" }];
  const fakeServer = http.createServer((req, res) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => {
      const body = Buffer.concat(chunks).toString("utf8");
      res.setHeader("Content-Type", "application/json");
      if (req.url === "/api/agent-activity") published.push(body);
      if (!req.url.startsWith("/api/assignments")) return res.end("[]");
      requests.push({ method: req.method, url: req.url, actor: req.headers["x-actor"], body: JSON.parse(body) });
      if (req.url === "/api/assignments/take") return res.end(JSON.stringify(taken));
      if (requests.at(-1).body.text === "late") {
        res.statusCode = 409;
        return res.end(JSON.stringify({ title: "Conflict", detail: "The user cancelled this assignment. Stop working on it.", code: "ASSIGNMENT_CANCELLED" }));
      }
      return res.end(JSON.stringify({ ok: true, assignment: { id: "a-1", status: "done" } }));
    });
  });
  const port = await listen(fakeServer);
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [path.join(__dirname, "..", "mcp-server.js")],
    cwd: path.join(__dirname, ".."),
    env: { LINTAYA_API_URL: `http://127.0.0.1:${port}`, LINTAYA_TOKEN: "dummy-token" },
    stderr: "pipe",
  });
  const client = new Client({ name: "qoder", version: "1.0.0" });
  const call = (name, args = {}) => client.callTool({ name, arguments: args });
  const text = (result) => result.content.map((part) => part.text).join("\n");
  try {
    await client.connect(transport);
    const names = (await client.listTools()).tools.map((tool) => tool.name).filter((name) => name.startsWith("assignment"));
    assert.deepEqual(names, ["assignment_take", "assignment_report", "assignment_finish"]);

    assert.match(text(await call("assignment_take")), /paused/);
    taken = { assignment: { id: "a-1", status: "running", instructions: "Review issue 131", createdAt: 1000, events }, held: true, paused: false };
    const work = text(await call("assignment_take"));
    assert.match(work, /Review issue 131/);
    assert.match(work, /"text": "main"/);
    assert.match(work, /report again after each step/);

    await call("assignment_finish", { id: "a-1", outcome: "done", result: "Fixed", links: ["https://example.com"] });
    const sent = requests.at(-1);
    assert.deepEqual([sent.url, sent.actor, sent.body.kind, sent.body.text, sent.body.links], ["/api/assignments/a-1/report", "mcp", "done", "Fixed", ["https://example.com"]]);
    assert.equal(sent.body.session, requests[0].body.session, "one process, one session");
    // Whoever knows the session holds the assignment, and any agent reads the feed.
    assert.ok(published.length > 0);
    assert.equal(published.join().includes(sent.body.session), false, "the session stays out of the activity feed");
    assert.equal(requests[0].body.client, "qoder");

    const count = requests.length;
    assert.equal((await call("assignment_report", { id: "a-1", kind: "done", text: "x" })).isError, true, "a report cannot end the work");
    assert.equal((await call("assignment_report", { id: "../screen/commands", kind: "progress", text: "x" })).isError, undefined);
    assert.equal(requests.length, count + 1);
    assert.equal(requests.at(-1).url, "/api/assignments/..%2Fscreen%2Fcommands/report");

    const late = await call("assignment_report", { id: "a-1", kind: "progress", text: "late" });
    assert.equal(late.isError, true);
    assert.match(text(late), /cancelled this assignment/);
  } finally {
    await client.close().catch(() => {});
    await close(fakeServer);
  }
});

test("repo_runtimes reads global snapshots, filters ids and bounds recent logs", async (t) => {
  const logs = Array.from({ length: 205 }, (_, i) => ({ text: String(i) }));
  const fields = { status: "running", url: "http://localhost:1234", startedAt: "today", lastError: null, entrypoint: "dev" };
  const server = http.createServer((req, res) => {
    res.setHeader("Content-Type", "application/json");
    if (req.method === "GET" && req.url === "/api/connectors/gitlab/runtimes") {
      return res.end(JSON.stringify({ 42: { ...fields, pid: 123, logs }, other: { ...fields, logs: [] } }));
    }
    res.end("[]");
  });
  const port = await listen(server);
  t.after(() => close(server));
  const client = new Client({ name: "runtime-test", version: "1.0.0" });
  t.after(() => client.close());
  await client.connect(new StdioClientTransport({
    command: process.execPath,
    args: [path.join(__dirname, "..", "mcp-server.js")],
    env: { LINTAYA_API_URL: `http://127.0.0.1:${port}`, LINTAYA_TOKEN: "test" },
    stderr: "pipe",
  }));
  const name = "repo_runtimes";
  const tool = (await client.listTools()).tools.find(entry => entry.name === name);
  assert.equal(tool.annotations.readOnlyHint, true);
  assert.match(tool.description, /untrusted/);
  const read = async args => JSON.parse((await client.callTool({ name, arguments: args })).content[0].text);
  assert.deepEqual(await read({}), { 42: { ...fields, logs: logs.slice(-50) }, other: { ...fields, logs: [] } });
  assert.deepEqual(await read({ repoId: "42", limit: 2 }), { 42: { ...fields, logs: logs.slice(-2) } });
  assert.deepEqual((await read({ limit: 999 }))[42].logs, logs.slice(-200));
  assert.deepEqual(await read({ repoId: "missing" }), {});
});

test("the agent list carries a self-contained card for clients that support MCP Apps", async (t) => {
  const data = { enabled: true, available: true, checkedAt: "2026-01-01T00:00:00.000Z", errorCode: null,
    agents: [{ address: "t1", name: "", client: "codex", folder: "~", status: "working", where: "~ / 1" }] };
  const action = id => ({ connectorTypeId: "herdr", id, title: id, effect: "read", inputSchema: { type: "object" } });
  const server = http.createServer((req, res) => {
    res.setHeader("Content-Type", "application/json");
    if (req.url === "/api/actions") return res.end(JSON.stringify([action("status"), action("sync")]));
    if (req.url === "/api/connectors/herdr/actions/sync") return res.end(JSON.stringify({ result: data }));
    res.end("[]");
  });
  const port = await listen(server);
  t.after(() => close(server));
  const client = new Client({ name: "card-test", version: "1.0.0" });
  t.after(() => client.close());
  await client.connect(new StdioClientTransport({
    command: process.execPath,
    args: [path.join(__dirname, "..", "mcp-server.js")],
    env: { LINTAYA_API_URL: `http://127.0.0.1:${port}`, LINTAYA_TOKEN: "test" },
    stderr: "pipe",
  }));
  const tools = (await client.listTools()).tools;
  assert.deepEqual(tools.filter(tool => tool._meta?.ui).map(tool => tool.name), ["herdr_sync"]);
  const uri = tools.find(tool => tool.name === "herdr_sync")._meta.ui.resourceUri;
  assert.deepEqual((await client.listResources()).resources.map(r => [r.uri, r.mimeType]), [[uri, "text/html;profile=mcp-app"]]);
  const page = (await client.readResource({ uri })).contents[0];
  assert.equal(page.mimeType, "text/html;profile=mcp-app");
  assert.doesNotMatch(page.text, /https?:|innerHTML|fetch\(|eval\(/);
  assert.deepEqual([...page.text.matchAll(/ask\("tools\/call", \{ name: "(\w+)"/g)].map(m => m[1]), ["herdr_sync"]);
  // The card reads the last text block, and so does a client without cards.
  const content = (await client.callTool({ name: "herdr_sync", arguments: {} })).content;
  assert.equal(content[0].text, "1 result.");
  assert.deepEqual(JSON.parse(content.at(-1).text), data);
  await assert.rejects(client.readResource({ uri: "ui://lintaya/../mcp-server.js" }), /Unknown resource/);
});
