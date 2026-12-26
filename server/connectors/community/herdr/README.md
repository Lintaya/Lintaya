# Herdr

English | [Español](README.es.md)

Community · Beta · Apache-2.0 · v0.1.0 · `agents.read`

In **Connectors → New connection → Herdr**, choose **Enable**, then **Test**. Open **Agents → Activity** to see agents on the Lintaya host. Disable the connection to stop new reads. It is off by default and has one connection. Users with Lintaya API access can see agent names, folders and tab labels when enabled.

## Local setup

Run Herdr as the same OS user as Lintaya, without elevation. No cloud account, API key, network connection or TLS configuration is involved. The operator can set an absolute `LINTAYA_HERDR_BIN` path in the server environment. Otherwise Lintaya checks Windows `%LOCALAPPDATA%\Programs\herdr-core\hc.exe`, the user's `~/.local/bin`, then PATH. Windows requires hc.exe. The only configuration field is the boolean `enabled`. Lintaya strips its private environment variables before launching the CLI.

| Operation | Effect | Parameters | Reversibility |
| --- | --- | --- | --- |
| List local terminals | read | Fixed `hc server status --json`, then `hc ls --json` | No changes |
| Read the hc manual | read | Fixed `hc --skill`, or `hc <command> --help` for a listed command | No changes, does not start Herdr |

`hc ls` starts a stopped Herdr, so Lintaya checks server status first. Scheduled sync skips this connector. The list excludes screens, command lines and titles. It uses a five-second timeout and a 256 KiB buffer. Concurrent reads share one query and a two-second memory cache. No pagination. Activity refreshes every five seconds while visible.

## Authenticated API v1

All paths below start with `/api/connectors/herdr`. Use Bearer authentication. Agents send `X-Actor` and consult the connection AI context before editing configuration.

| Method and path | Result |
| --- | --- |
| GET /config | Public enabled and configured flags |
| POST /config | Accepts only `{"enabled":true}` or `{"enabled":false}` |
| GET /agents | enabled, available, agents, checkedAt (ISO), errorCode, control { enabled, local } |
| POST /test and POST /sync | Same read, safe status and latency. Disabled returns 400, provider failure 502 |

The read actions `status` and `sync` accept an empty object and return the snapshot defined in [actions.js](actions.js). Only live rows with a status or a recognized client are included. Each has address, name, client, folder, status and where. The home prefix becomes ~. Missing status means starting. Unexpected values become unknown. A program reporting a status can appear as an agent. The server stores no agent list. Errors distinguish missing CLI, denied access, no response and invalid JSON or structure.

The read action `guide` returns the manual of the installed version, by `topic` or by `command`. MCP clients get these actions as `herdr_status`, `herdr_sync` and `herdr_guide`. While the connection is enabled, the built-in Assistant can list agents and read the manual. Agent names, folders and statuses then reach the AI provider configured for it. Neither can send, open or close anything. In clients that support MCP Apps, `herdr_sync` also shows a [card](../../../mcp-cards/agents.html) with each agent's state and a refresh button.

## Optional local panel

Start Lintaya with `LINTAYA_HERDR_CONTROL=1` and enable the connection. Choose **Write** on an agent in Activity. Control is off by default. Every panel request requires API authentication, localhost without a proxy and a human approval session. The screen can contain secrets. An instruction can run code under the agent's account. Avoid secrets in instructions, which pass through local process arguments and may remain in Herdr.

Routes below extend `/agents/:address` for a local address such as `t2`. They target recognized live agents only. No control is exposed to MCP or the Action Registry.

| Method and suffix | Local effect and parameters |
| --- | --- |
| GET | Read createdMs, status, kind and turn |
| GET /screen | Read up to 200 history lines plus the screen, limited to the last 40,000 plain text characters. The panel supplies createdMs to detect replacements |
| POST /send | Send one line of 1–2000 characters as text with createdMs and a UUID requestId |
| POST /submit | Submit the existing draft once using createdMs, a new requestId and the previous sendId |
| POST /interrupt | Request interruption of a working turn after confirmation, with createdMs. Returns outcome |

The panel refreshes every two seconds while visible and clears the screen on approval expiry. Lintaya excludes screen contents, instructions and folders from activity logs. Sends and interruptions can have irreversible effects. Interrupting cannot undo work.

The protocol follows hc 0.1.23. Only idle and done accept text. Idle uses the CLI status guard. For done the CLI lacks that guard, so a change after the last check remains possible. Handle permission, sign-in and question dialogs in Herdr. A send can wait 75 seconds and is never retried automatically. Only an explicit started flag confirms delivery. A later turn number signals turn completion, without verifying success. After an unconfirmed send, another message is refused until you confirm that the agent's box is empty, because both texts would be joined. Text is only sent when the program in front is that agent; if it has exited, or Herdr cannot show it (as in a resumed terminal), nothing is sent. The Activity list does not make this check, so a closed agent can still appear there as free. For an unconfirmed send, use **Press Enter** only when the intended draft is visible and unchanged. The server checks the agent and turn but cannot verify the draft itself. The last 100 request IDs and results live in process memory and are lost on restart.

## Verification and support

Run `npm run test:connectors` from server. Tests inject CLI fixtures. No live version has been certified. Validate the JSON format and permissions on each supported OS before promotion. Report compatibility problems through repository issues with sanitized examples. Follow [SECURITY.md](../../../../SECURITY.md) for vulnerabilities.
