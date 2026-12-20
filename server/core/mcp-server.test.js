const assert = require("node:assert/strict");
const http = require("node:http");
const path = require("node:path");
const test = require("node:test");

const { Client } = require("@modelcontextprotocol/sdk/client/index.js");
const { StdioClientTransport } = require("@modelcontextprotocol/sdk/client/stdio.js");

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
