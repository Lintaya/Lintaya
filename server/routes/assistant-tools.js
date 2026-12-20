// REST adapter for the Builder tools (server/core/assistant-tools.js) so agents
// outside Lintaya — MCP clients, the CLI, scripts — get the same capabilities as
// the built-in assistant, under the same rule: read tools run immediately, write
// tools never do. A write call only files a proposal in the Approval Center, and
// routes/approvals.js runs it once a human approves it there.
const { AppError } = require("../core/errors");
const { ASSISTANT_CONNECTOR_TYPE_ID } = require("./approvals");

// Same shape the executor uses for connector actions: an X-Actor header marks the
// caller as an agent; without one the request is not identified as human.
function requesterFor(req) {
  const actor = String(req.get("X-Actor") || "").trim().slice(0, 64);
  return actor ? `agent:${actor}` : "unverified:local";
}

// Shallow check of the tool's input schema, enough to reject a proposal that is
// missing required fields before it reaches a human. The write handler still
// validates the full input when the approved proposal runs.
function checkInput(def, input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw AppError.badRequest("input-must-be-object");
  const props = def.inputSchema?.properties || {};
  for (const key of def.inputSchema?.required || []) {
    const value = input[key];
    if (value === undefined || value === null || value === "") throw AppError.badRequest(`missing-${key}`);
  }
  for (const [key, value] of Object.entries(input)) {
    const type = props[key]?.type;
    if (!type || value === undefined || value === null) continue;
    const ok = type === "array" ? Array.isArray(value)
      : type === "object" ? typeof value === "object" && !Array.isArray(value)
      : typeof value === type;
    if (!ok) throw AppError.badRequest(`invalid-${key}`);
  }
}

function registerAssistantToolRoutes({ app, requireAuth, approvalStore, assistantTools, kvGet, kvGetByPrefix, sendAppError }) {
  for (const [name, dep] of Object.entries({ app, requireAuth, approvalStore, assistantTools, kvGet, sendAppError })) {
    if (!dep) throw new TypeError(`registerAssistantToolRoutes requires ${name}`);
  }
  const { TOOL_DEFS, isReadTool, isWriteTool, runReadTool, describeToolCall } = assistantTools;

  app.get("/api/assistant/tools", requireAuth, (req, res) => {
    try {
      res.json(TOOL_DEFS.map(d => ({ name: d.name, kind: d.kind, description: d.description, inputSchema: d.inputSchema })));
    } catch (err) { sendAppError(res, err, req); }
  });

  app.post("/api/assistant/tools/:name", requireAuth, (req, res) => {
    try {
      const name = req.params.name;
      const def = TOOL_DEFS.find(d => d.name === name);
      if (!def) throw AppError.notFound("assistant-tool-not-found");
      const input = req.body && typeof req.body === "object" ? req.body : {};

      if (isReadTool(name)) {
        return res.json({ ok: true, result: runReadTool(name, input, { kvGet, kvGetByPrefix }) });
      }
      if (!isWriteTool(name)) throw AppError.notFound("assistant-tool-not-found");

      checkInput(def, input);
      const approval = approvalStore.request({
        connectionId: ASSISTANT_CONNECTOR_TYPE_ID,
        connectorTypeId: ASSISTANT_CONNECTOR_TYPE_ID,
        actionId: name,
        actionTitle: describeToolCall(name, input),
        input,
        requester: requesterFor(req),
      });
      res.status(202).json({ ok: false, status: "approval-required", approval });
    } catch (err) { sendAppError(res, err, req); }
  });
}

module.exports = { registerAssistantToolRoutes };
