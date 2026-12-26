# Set up Lintaya

English | [Español](SETUP.es.md)

This guide starts Lintaya on one computer for development or a private LAN/VPN
deployment. It does not deploy a public multi-tenant service. Read
[SECURITY.md](SECURITY.md) before adding real credentials.

## Prerequisites

| Requirement | Why it is needed |
|---|---|
| Git | Obtain and update the source. |
| Node.js 22.12+ or 24 | Run the server and CLI; Node 24 is preferred. |
| npm | Install the committed server dependencies. |
| Docker (optional) | Run a self-hosted Bitwarden service. |
| Network access (optional) | Reach systems configured through connectors. |

Install with `npm ci --ignore-scripts`. better-sqlite3 ships prebuilt binaries, but
npm still tries to compile it unless scripts are off. On a Windows computer without
Visual Studio Build Tools that fails and leaves `node_modules` empty. Stop Lintaya
before reinstalling.

## Start a local development server

```powershell
git clone <repository-url> lintaya
Set-Location lintaya\server
npm ci --ignore-scripts
npm run check
npm run dev
```

Open http://localhost:3000. On the first start, with no LINTAYA_TOKEN in the
environment, the server generates a random API token, prints it once and stores
it in server/.lintaya-token, which Git ignores. Paste that value into the app
when it asks for the access token. No origin is authenticated by default, not
even localhost.

## Create a local configuration

Copy the example without committing the resulting file:

```powershell
Copy-Item start-dev.example.js start-dev.js
```

Leave LINTAYA_TOKEN commented out to keep the generated token, or set it to a
strong, unique value of your own. The server refuses to start when the token is
one of the example values published in this repository and HOST is not
loopback; set a unique token, or bind to HOST=127.0.0.1 for a local-only run.
Then start the server:

```powershell
node .\start-dev.js
```

In the browser, enter that token in Settings when prompted. Browser storage is
per origin: http://localhost:3000 and http://localhost:3001 each ask once for
the same server token. The unauthenticated GET /api/health endpoint is useful
for checking that the server is alive; authenticated API routes require
Authorization: Bearer <LINTAYA_TOKEN>.

Do not commit start-dev.js, personal-hq.db, vault exports, backup files, tokens,
or private keys.

## Set the approval password

Approving an action and exporting or restoring a backup need an approval
password, separate from the API token that agents and the CLI also hold. Until
you set it, those operations are refused. From the repository root, in your own
terminal:

```powershell
node server/set-approval-password.js
```

The command asks for at least 8 characters and stores only a salted hash in
server/.lintaya-approval, which Git ignores. Run it again to change the
password. Set LINTAYA_APPROVAL_FILE, for both the command and the server, to
keep the file elsewhere. The app asks for the password when it is needed and
remembers it for 15 minutes in that tab.

Do not give this password to an agent. It protects against an agent that only
has the API token; one that can write files or run commands as your user on the
server could replace the file.

### Write to agents in Herdr (optional)

Enable Herdr in Connectors and start Lintaya with `LINTAYA_HERDR_CONTROL=1`.
This switch is off by default and independent of the local shell. On localhost,
open Agents → Activity → Write and enter your approval password. Instructions can
run code as your user and the screen can contain secrets. See the
[Herdr guide](server/connectors/community/herdr/README.md) before using it.

### Terminal on this computer (optional)

**Agents → Terminal** opens a shell in Lintaya, in the folder you choose, so you
can run codex or another agent by hand. It is off by default, because whoever
opens it can do anything your user can on that computer. To turn it on, start
the server with LINTAYA_LOCAL_TERMINAL=1.

- Opening it asks for the approval password. The API token is not enough, so an
  agent connected over MCP cannot open it.
- It only opens from the computer Lintaya runs on, at localhost. For a server
  elsewhere, use an SSH tunnel: `ssh -L 3000:127.0.0.1:3000 you@server`.
  Behind a reverse proxy it stays closed.
- It uses PowerShell on Windows and your own shell on Linux and macOS. Lintaya's
  settings and secrets are left out of its environment.
- There is one terminal at a time. It keeps running when you go to another
  screen, and closes after 4 hours with nobody watching or when Lintaya stops.

It needs the optional package node-pty, which `npm ci --ignore-scripts` installs
with ready-made builds for Windows, macOS and Linux (glibc). Without it, the rest
of Lintaya works as usual.

## Configure connector secrets

Connector configuration uses LINTAYA_SECRET_STORE. Keep secrets outside the
repository in every mode.

| Mode | Use | Requirement |
|---|---|---|
| legacy | Compatibility with existing local data. | Secrets remain in local connector KV data. |
| local | Encrypt connector secret fields locally. | Set a strong LINTAYA_SECRET_KEY. |
| bitwarden | Store connector secrets in a Bitwarden Secure Note. | Use VAULT_MODE=bitwarden and unlock the vault. |

For local, set both values before starting the server:

```powershell
$env:LINTAYA_SECRET_STORE = "local"
$env:LINTAYA_SECRET_KEY = "<strong-secret-kept-outside-git>"
node .\start-dev.js
```

The first read of an existing connection may migrate its secret fields into the
configured store. Deleting a connection also removes its stored secrets. A
locked Bitwarden vault prevents operations that need those secrets until it is
unlocked.

## Optional: Bitwarden

Bitwarden is optional. The default example runs with VAULT_MODE=demo; all other
local features can be developed without a vault.

For a self-hosted vault, configure the separate bitwarden/ directory using its
example environment file and follow Bitwarden's official hosting guidance. Then
set VAULT_MODE=bitwarden, BW_CLIENTID, and BW_CLIENTSECRET in the gitignored
start-dev.js. Never place those values in source control or a public issue.

## Back up and move a local instance

Use **Settings → Backups** to create an encrypted .lhq backup and restore it on
the destination server. Each server has its own approval password, which is not
part of the backup. The backup can contain Lintaya data and configured
connector values, so transfer it only through a trusted encrypted channel and
keep its password separately.

Do not copy a live SQLite database, its -wal/-shm files, or an active Bitwarden
volume by hand. Stop the relevant service first, or use the product's logical
export/import process. A .lhq backup does not include a Bitwarden master
password, an unlocked vault session, local repository clones, or third-party
account recovery material.

## Verify and troubleshoot

```powershell
Invoke-WebRequest http://localhost:3000/api/health | Select-Object -Expand Content
Set-Location ..\cli
node bin/lintaya.js health --url http://localhost:3000
```

If a connector cannot reach a provider, verify its URL, credentials, network or
VPN access, and connector status in the app. If an operation reports
vault-locked, unlock Bitwarden in the Passwords module and retry. Do not paste
tokens, private hostnames, or complete diagnostic responses into public issues.
