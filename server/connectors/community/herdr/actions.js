const { readAgents } = require("./client");
const { readGuide, COMMANDS } = require("./guide");

function registerHerdrActions({ registry, read = readAgents, guide = readGuide }) {
  const text = { type: "string" };
  const nullable = { type: ["string", "null"] };
  const agent = {
    type: "object", additionalProperties: false,
    required: ["address", "name", "client", "folder", "status", "where"],
    properties: { address: text, name: text, client: text, folder: text, status: nullable, where: text },
  };
  for (const id of ["status", "sync"]) {
    registry.registerAction({
      id, connectorTypeId: "herdr", effect: "read",
      title: id === "status" ? "Check Herdr availability" : "List open Herdr agents",
      inputSchema: { type: "object", additionalProperties: false },
      outputSchema: {
        type: "object", additionalProperties: false,
        required: ["enabled", "available", "checkedAt", "errorCode", "agents"],
        properties: { enabled: { type: "boolean" }, available: { type: "boolean" },
          checkedAt: text, errorCode: nullable, agents: { type: "array", items: agent } },
      },
      handler: async ({ services }) => read(services.store.getConfig()?.enabled === true),
    });
  }
  registry.registerAction({
    id: "guide", connectorTypeId: "herdr", effect: "read",
    title: "Read the manual of the installed Herdr CLI (hc). Without input: overview and list of topics. With topic: that section. With command: its exact options. Reference only, it runs nothing in Herdr",
    inputSchema: {
      type: "object", additionalProperties: false,
      properties: {
        topic: { type: "string", maxLength: 100, description: "A title from the returned topics" },
        command: { type: "string", enum: COMMANDS, description: "An hc command, for its options" },
      },
    },
    outputSchema: {
      type: "object", additionalProperties: false,
      required: ["enabled", "errorCode", "title", "text", "topics", "commands"],
      properties: { enabled: { type: "boolean" }, errorCode: nullable, title: text, text,
        topics: { type: "array", items: text }, commands: { type: "array", items: text } },
    },
    handler: async ({ input, services }) => guide(services.store.getConfig()?.enabled === true, input),
  });
}

module.exports = { registerHerdrActions };
