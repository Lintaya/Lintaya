# Connect via MCP

English | [Español](via-mcp.es.md)

Lintaya ships an MCP (Model Context Protocol) server so an AI agent — Claude
Code, or any other MCP-capable client — can call your connectors as tools.
Like the CLI, it's a thin caller: it holds no database connection and no copy
of connector logic, it only calls the same HTTP API the dashboard uses (see
[ADR-011](../../adr/011-connector-actions-rest-mcp.md)). That means **the
Lintaya server must be running and reachable** for these tools to work —
unlike the dashboard's own local state, MCP has nothing to fall back on if the
server is down.

## Setup

Add an entry to `.mcp.json` at the repository root:

```json
{
  "mcpServers": {
    "lintaya": {
      "command": "node",
      "args": ["server/mcp-server.js"],
      "env": { "LINTAYA_TOKEN": "dev-token" }
    }
  }
}
```

`LINTAYA_TOKEN` must match the token the running server was started with. By
default the MCP server calls `http://127.0.0.1:<PORT>` (port 3000 unless
overridden) — set `LINTAYA_API_URL` in the same `env` block to point it at a
different host or port. If a connector uses a self-signed certificate (e.g. an
internal vCenter), also set `NODE_TLS_REJECT_UNAUTHORIZED: "0"`.

## What's available today

Every registered action, across all 13 connector types, is a tool — 31 in
total. Eight are hand-written, with real added value over a raw action call
(derived summaries, filtering):

```text
vcenter_summary          vms/hosts/clusters/datastores counts, last sync
vcenter_list_vms         filter by power state, env, name
vcenter_find_vm          look up one VM by name
vcenter_list_hosts       filter by connection state
vcenter_sync             trigger a fresh sync from vCenter
bitwarden_status         server health + CLI login status
bitwarden_list_items     names/users/folders — never passwords
bitwarden_get_password   requires the vault already unlocked via the Passwords page
```

The other 24 are generated straight from the Action Registry, one tool per
action, named `<connectorTypeId>_<actionId>` — `gitlab_sync`, `github_status`,
`plane_create-issue`, `plane_delete-issue`, `outline_delete-document`, and so on for Bitbucket,
Portainer, Qportal, Outlook, Outlook Local, and Anthropic. Each accepts an
optional `connectionId` on top of the action's own input fields, defaulting
to the type id itself — pass a different one to target an extra connection of
the same type (e.g. `gitlab2`, "GitLab CICD").

Every action-backed tool calls
`POST /api/connectors/:id/actions/:actionId`, tagged `actor: mcp` so it shows
up in **Logs → Conectores** like any other write. Destructive actions (such as
Outline's `delete-document` and Plane's `delete-issue`) return
`pending-approval` first. They run only after a local human reviews the exact
request in **Approval Center**; agents cannot approve their own
requests, because approving needs a password that only you have.

## Building Boards, Blocks and Dashboards

The same Builder tools Lintaya's built-in assistant uses are also MCP tools,
generated from `GET /api/assistant/tools` with the same names. Clients show
them under the server's name, as in "lintaya: list boards":

| Tool | What it does |
| --- | --- |
| `list_boards` | existing Boards (id, title, block count) |
| `list_dashboards` | existing Dashboards and the Boards they hold |
| `list_connector_blocks` | live blocks of the connectors you configured |
| `list_custom_blocks` | existing custom Blocks, to reuse their ids |
| `create_board` | a Board with existing Block ids |
| `create_content_block` | a Markdown or HTML Block |
| `create_qr_block` | a static QR Block |
| `add_connector_block` | a Block with live data from one connector |
| `create_dashboard` | a Dashboard from existing Board ids |
| `create_dashboard_bundle` | Blocks, Boards and Dashboard in one proposal |
| `approval_status` | the status of a request the agent filed |

The `list_` tools run at once. The `create_` and `add_` tools never create
anything themselves: each one calls `POST /api/assistant/tools/:name`, which
files a request in **Approval Center** and returns its `approvalId`. Lintaya
creates the Board, Block or Dashboard only when a human approves it there.
The agent can follow the request with `approval_status`.

## Following the agent from Lintaya

Every tool has a readable `title` (such as "Lintaya: Propose a Board") and
annotations that tell the client which tools only read. Each result starts with
a one-line summary, such as `3 results.`, before its JSON.

The same steps show up in Lintaya while the agent works. The MCP server reports
each call to `POST /api/agent-activity` (running, then done, failed or waiting
for approval), and the **Agent at work** panel, in the bottom right corner of
every screen, lists them live. A step that filed a proposal shows the
approval's state and a **Review** button, so you can keep the agent's
transcript on one side and approve from Lintaya on the other. The panel hides
itself ten minutes after the agent's last step.

Only the tool's title and that summary are reported, never the tool's
arguments or the data it returned. The feed lives in the server's memory (the
last 200 steps); the audit trail stays in **Logs** and the **Approval Center**.
