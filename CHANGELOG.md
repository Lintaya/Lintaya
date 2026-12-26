# Changelog

All notable user-facing changes to Lintaya will be documented in this file.

The format follows the principles of Keep a Changelog. Public releases use
Semantic Versioning, beginning with prereleases before the first stable release.

## [Unreleased]

### Added

- With Herdr enabled, the Assistant can list open agents and read the installed hc manual. MCP clients get the manual too.
- In MCP clients that support MCP Apps, listing Herdr agents shows a card with their state.
- An optional localhost panel lets you read, message and interrupt open Herdr agents with the approval password.
- Enable Herdr in Connectors to see open local agents and their status in Agents → Activity.
- The read-only MCP tool `repo_runtimes` shows Play status and recent logs across providers.

### Fixed

- Stop asks before closing an existing Astro server and rechecks its PID. Play ignores commented-out default locales.
- Play reuses an existing Astro dev server and opens the default locale when the root page returns 404.
- Play waits up to five minutes for Node dev servers. If a server starts after
  Play reports an error, its open viewer now loads the app automatically.

## [0.1.0-beta.4] - 2026-12-24

### Added

- **Agents** is marked as Beta in the menu while its new parts are being tested.
- Assignments: in **Agents → Assignments** you write a piece of work and any
  agent connected over MCP can take it, report progress, ask you something and
  hand in the result. Sending one needs the approval password, agents cannot
  create or answer them, and you can pause, cancel or put one back in the list.
  Restart Lintaya and your agents after updating to get the three new tools.
- A terminal in **Agents → Terminal**, to run codex or another agent by hand on
  the computer Lintaya runs on. It is off by default: start the server with
  `LINTAYA_LOCAL_TERMINAL=1`. Opening it needs the approval password, it only
  opens from that same computer, and it does not receive Lintaya's secrets.
  After updating, run `npm ci --ignore-scripts` in `server/`.
- A demo of Lintaya that runs entirely in the browser, with made-up data and a
  simulated agent. `node scripts/build-demo.mjs` builds it into `dist-demo/`,
  and `node scripts/serve-demo.mjs` shows it on your computer. It has no
  server, vault, SSH or connection settings, and reloading starts it over.

### Changed

- The MCP server now runs on version 2 of the MCP SDK. Agents that already use
  the 2026-07-28 protocol can connect with it, and the ones on earlier
  versions keep working as before. After updating, stop Lintaya, run
  `npm ci --ignore-scripts` in `server/`, and restart Lintaya and your agents.
- The browser libraries in `vendor/` are now checked on GitHub: every file must
  match its recorded version, and a known vulnerability of moderate severity or
  higher fails the security checks. Dependabot does not watch that folder.
- Updated Marked, which renders Markdown, from 12.0.2 to 18.4.4. Placeholders
  with an underscore, such as `<LINTAYA_TOKEN>`, are now visible; the browser
  used to take them for HTML tags.

### Security

- Updated DOMPurify, which cleans the HTML of blocks and emails, from 3.1.6 to
  3.5.2. The old version had 25 published advisories; most concern options
  Lintaya does not use.

### Fixed

- Repositories and Containers no longer mix Spanish and English: buttons,
  filters, status labels, tabs and messages follow the language in Settings.
  Dates across Lintaya do too.
- Dark mode: the filter menus showed white text on white, and the green, amber
  and red labels were almost unreadable.
- An open Lintaya no longer comes up blank after an update that changes a
  browser library. The browser kept showing the previous page, which refuses the
  new files. This update is the last one that may need one manual reload.

## [0.1.0-beta.3] - 2026-12-23

### Added

- A new Agents screen, at the foot of the sidebar, lists every external
  agent that has worked in Lintaya over MCP: who it was, what it did and
  when. The floating notice only ever showed the latest session, and only
  for ten minutes, so an agent that stopped a quarter of an hour ago had
  nowhere to be seen.
- Settings → System → Doctor can tell you when a newer Lintaya has been
  published. It is off by default and says plainly what turning it on does:
  Lintaya asks GitHub once an hour, and GitHub sees this machine's public IP.
  Off, Lintaya does not contact GitHub to look for versions.
- The Assistant's badge now reports whether its provider actually answers,
  rather than only whether one is configured.

### Fixed

- The Assistant no longer claims to be LIVE when its provider is unreachable.
- Encrypted backups now include dynamic QR links. They were left out, so after
  restoring on another machine every printed dynamic QR code stopped working.
  Older backups still restore, and leave the QR links already there untouched.
- Spanish interface texts no longer mix two forms of address, and the delete
  connection dialog has its missing accents. Thirty icon names that existed
  only in Spanish are now defined in English too.
- The server package reports the same version as the product. It had stayed at
  0.1.0-beta.1 when 0.1.0-beta.2 was published.

## [0.1.0-beta.2] - 2026-12-23

### Security

- Updated es-toolkit in the CLI (GHSA-mc5p-3gj7-h877) and hono in the server
  (GHSA-fchq-xxfc-3c5m) to patched versions.
- The Bitwarden CLI now runs with patched copies of koa, papaparse and parse5
  (GHSA-hmmp-q352-cg4j, GHSA-2m3w-6mh6-8j3w, GHSA-wp8c-jm64-5g84). On Node.js 22
  the server needs 22.12 or later.
- The bundled Mermaid is now 10.9.8. The previous 10.9.1 wrote sequence-diagram
  labels into the page before sanitizing them (CVE-2025-54881), so a diagram in
  a repository, an Outline document or an imported workspace package could run
  script with access to the API token.
- Git operations send the provider token only to the host the project is cloned
  from. The header used to apply to every URL, so a recursive clone also handed
  it to whatever host a submodule pointed at, and a fetch to every other remote.
- The MCP server encodes every id it places in an API path. A crafted
  `connectionId` could leave the actions route and reach other write endpoints
  that MCP clients can otherwise only propose through the Approval Center.
- A WebSocket upgrade with an invalid request target is refused instead of
  stopping the server. It was reachable without a token.
- GitHub actions accept only a plain `owner/name` as their project. A crafted
  value could turn a write action, such as opening a pull request, into a merge
  that skipped the Approval Center.
- Plane actions and routes refuse ids that are not plain identifiers. A crafted
  issue id could turn an approved "delete issue" into the deletion of the whole
  project.
- Importing connections can no longer send a saved credential to another server.
  A file that changes the address of a connection with a saved credential is
  refused, and the dialog now shows each destination before importing.
- Approving an action and exporting or restoring a backup now need an approval
  password that agents do not have. Leaving out `X-Actor` used to be enough to
  pass as a human. **Set it once** with `node server/set-approval-password.js`;
  until then those operations are refused.
- Container consoles now accept only a validated Docker container ID. The server
  builds the `docker exec` command itself, so an untrusted Portainer response
  cannot inject shell commands into an SSH session.
- A first deploy no longer comes up holding a credential that is published in
  this repository. The app used to hand itself the token `dev-token` on
  `http://localhost:3000` and write it over whatever was in storage, so that
  origin was authenticated for anyone who could open it — and an install that
  had set a real `LINTAYA_TOKEN` lost it on every reload and answered 401 to
  its own owner. No origin is authenticated by default now: one with no token
  stored asks for one.
- An install with no `LINTAYA_TOKEN` generates its own on first start and keeps
  it in the gitignored `server/.lintaya-token`, so it is usable without ever
  falling back to a shared value. The file is created with an exclusive open,
  so two processes starting at once cannot each mint a token and overwrite the
  other's, and the value is printed only to a terminal — never into the stdout
  a service manager or CI job keeps and shows to more people than the file
  does. Setting `LINTAYA_TOKEN` deletes the stored file, so losing that
  variable in a later deploy cannot silently re-accept the token it replaced —
  but only once the replacement server is actually serving, so a start that
  dies on a busy port or a refused token still leaves the credential every
  browser holds to roll back to.
  Both guarantees fail closed: a token file that cannot be deleted stops the
  start rather than surviving the rotation, and one that does not hold a whole
  generated token stops the start rather than authenticating on whatever a
  process killed mid-write left behind — a prefix is a shorter, guessable
  credential, not a token.
- Dropping the published defaults from this repository does nothing for an
  install that already copied one into its own `start-dev.js`, so the server
  now refuses to start while it holds a documented example token and binds
  anywhere other than loopback, and says which of the two ways out to take. A
  token that is merely short, or public on a local-only bind, is called out in
  the startup log instead.
- The demo vault lost its `dev-master` default in every `NODE_ENV` — without
  `VAULT_MASTER_PASSWORD` the Passwords tab stays locked and says so. `npm run
  dev` no longer injects either credential, and `start-dev.example.js` ships
  them commented out instead of working.
- The access-token prompt no longer traps a browser that blocks Web Storage.
  It used to store the token, get nothing back, reload, and ask again forever.
  Each store is now written on its own and read back to confirm it took, a
  store that refuses the new token has its stale one cleared so it cannot
  outrank the store that did accept it, a token that could not be persisted
  takes precedence over whatever a store would not let go of, and the gate
  closes without reloading instead of looping. Signing out checks the same
  thing: a browser that keeps the token anyway is said so plainly, rather than
  reloading into a session the user was just told had ended.

### Changed

- Live build shows image placeholders and a notice listing external hosts; users
  can accept the draft's exact image URLs before creating the Dashboard.

- Home's two zones are separated by the same handle the Dashboard uses, and at
  the same distance. The zones sat 44 px apart — the grid added its own gap on
  each side of the 12 px handle — against the Dashboard's 12 px, and blocks
  stacked 16 px apart against its 10 px. The handle is now the Dashboard's own
  component rather than a copy of its looks, so the two screens cannot drift
  apart again; its keyboard step moves by a percentage of the width, which
  makes an arrow press shift the divider by the same amount in either
  direction, and dragging accepts touch and pen and not only a mouse.
- Home is headed by its own title, like every other view.

- The public build ships the community connectors only. The enterprise and
  development tiers — Qportal, UCS Manager, vCenter, Outlook, Outlook local and
  Lintaya remote — moved to their own repository, installed from a directory
  outside this tree (ADR-014 Phase 3). Anthropic moved with them: it is not
  ready to be public. Nothing about installing them is special-cased; they are
  discovered the way any dropped-in connector is, and removing the directory
  removes the connectors. The pack carries code and never credentials, so each
  machine is still configured once through the UI.

- The service worker's cache key is no longer stored in the tracked `sw.js`.
  The dev entry-point used to rewrite that file on every start, so a clean clone
  went dirty just by running the server and each restart produced a meaningless
  version bump in history. `sw.js` now carries a placeholder and the server
  injects the real key while serving `/sw.js`
  (`server/core/services/sw-version.js`): the release version in production, and
  in development a fingerprint of the client sources, so editing a view retires
  the stale cache on the next load without restarting the server.

- The committer identity used for commits on local clones is no longer
  hardcoded in `server/routes/repos.js`. It is now a per-connection setting
  edited from the connector's detail panel (kv `connector-commit-identity`,
  `GET`/`POST /api/connectors/:id/commit-identity`), resolved connection → base
  type → the `GIT_COMMIT_IDENTITY` environment variable, which remains as the
  headless/CI fallback. Unset by default, in which case git keeps resolving the
  identity itself. It is deliberately a structured field rather than a line of
  the connector's AI context: the server applies it to every commit, whether the
  caller is the user or an agent, so an agent must not be able to redefine it.
- Public product identity changed from Personal HQ / Personalv2 to Lintaya.
- Entry point renamed `Personal HQ.html` → `Lintaya.html`; the server keeps a
  301 redirect from the old path so PWA installs made before the rename keep
  working.
- Mobile layouts now collapse dashboard and catalog grids, keep the navigation
  drawer scrollable, and respect safe areas without overlapping content.
- The Lintaya logo remains visible in the mobile header on every route.
- The environment-specific vCenter connector ID `vc-mex` was replaced by the
  generic `vcenter` ID, with automatic migration of existing local data.
- Supported Node.js runtime policy moved to maintained LTS lines.
- Server startup now calls `listen()` only from the executable entrypoint.


### Added

- **QR blocks**, a third block kind beside Connector and IA, built from the
  Block Builder and usable on Home and in any Board. A block encodes a URL or
  text, carries the Lintaya mark knocked out of its centre by default, and
  downloads as SVG or PNG from its panel header. The encoder is vendored
  (qrcode-generator 2.0.4, MIT) and the SVG renderer is ours, so the module
  shape, the logo cut-out and the export stay under Lintaya's control and keep
  working offline.
  - The error-correction level is not a setting. L/M/Q/H mean nothing to anyone
    who does not know the format, and choosing wrong breaks the code silently,
    so it is derived: H whenever a logo is on, otherwise the highest level that
    does not make the symbol bigger, which is often a free upgrade on short
    URLs.
  - The logo is knocked out on an opaque plate that never covers a finder,
    timing or alignment pattern, and its area is capped against the usable
    error-correction budget. Where a payload leaves no room, the builder says
    so instead of quietly dropping the logo.
- **Dynamic QR links.** A dynamic block encodes a short link back to Lintaya
  rather than the destination itself: a scan reaches `/r/<code>`, the server
  looks the code up and answers with the current destination. The printed
  pattern never changes, so the destination can be repointed without
  reprinting, and every scan passes through the server and is counted.
  `/r/<code>` takes no token, because a phone scanning a printed code carries
  none.
- **Settings → Application → Builder**, holding system-wide options for the
  blocks people create here. It starts with a switch for dynamic QR codes,
  **off by default**: on a Lintaya reached as localhost or a private address,
  a dynamic code would be printed pointing somewhere no phone can open. The
  public base URL moved in beside it, and turning the switch on while that
  address is local or private warns before anything is printed.
- Settings > System > Doctor reports external program availability, module
  readiness, approval password setup, and installed package consistency in
  English and Spanish. Read-only checks run after startup, every 15 minutes,
  or on request, with repair guidance and accessible attention indicators.
- Devices can connect through an optional SSH jump host, with separate vault or
  manually entered passwords for each hop, hop-specific retry prompts, and
  copied SSH commands that include the jump route. Session reuse distinguishes
  target ports, bastions and credentials; connection passwords stay in memory.
- An agent connected over MCP can change what Lintaya shows: `screen_show_view`
  opens a module, Board or Dashboard in the tab you are looking at,
  `screen_refresh` re-reads its lists and `screen_list_views` names what can be
  opened. Each change shows a notice with a way back, and Lintaya asks first when
  you have work open. The tools only navigate and refresh, and **Settings →
  Navigation → Screen control** turns them off per browser.
- **Builder → Live build** shows a Dashboard while an agent puts it together over
  MCP with the new `draft_` tools: Boards, zones and Blocks appear as they are
  added, live data included. It stays a draft until you press Create, which asks
  for the approval password.
- While an agent builds, the zone it fills next shows who is working: the Lintaya
  boat for Claude, and an animated drawing for Codex, Cursor, Gemini, VS Code or
  any other agent. Settings → Builder → Live build loader picks another one.
- Live build says when the server has no approval password yet, with the command
  to set it, and keeps Create off until there is one, instead of filing a
  request nobody can approve.
- Settings → AI Assistant and Synchronization no longer stay on "Loading…" when
  the server does not answer: they show the error and a Try again button.
- Drag the sidebar edge far enough, or click it, to fold the sidebar to icons and
  open it again.
- `create_dashboard_bundle` accepts Blocks with live connector data, limited to a
  repository or project, and an explicit zone for each Block.
- The Builder tools of the built-in assistant (list and create Boards, Blocks
  and Dashboards) are now available to external agents: `GET
  /api/assistant/tools` lists them and `POST /api/assistant/tools/:name` runs
  them, and the MCP server exposes them under the same names (`list_boards`,
  `create_board`...) plus `approval_status`. Read tools run at once; write tools only file a
  request in the Approval Center and nothing is created until a human approves
  it there.
- An **Agent at work** panel shows, live and on every screen, the steps an
  external agent takes over MCP: each tool call with a one-line summary, and
  for a proposal the approval's state with a button to review it. The MCP
  server reports the steps to `/api/agent-activity` (title and summary only,
  never arguments or data), and its tools now carry readable titles and
  read-only annotations, with each result led by the same summary. The server
  also announces its name, icon and website to clients that show them.
- A LinkedIn connector, entering as **beta 0.1.0**. A post is a Home block
  created from the Block Builder like a QR block, and its preview is the feed
  card itself: the same font stack, colours and "…see more" cut LinkedIn uses,
  measured on the live feed rather than guessed. Publishing goes through the
  Action Registry, and a post is never published twice: LinkedIn has no
  idempotency key and no way to ask whether a post exists, so the intent is
  recorded before the call and an interrupted attempt is left unconfirmed for
  the member to check, never retried on its own. Deleting a post from Lintaya
  goes through the Approval Center; one deleted by hand on LinkedIn can be
  marked as such. The account, pending, activity and published blocks are
  built from what Lintaya itself knows, because LinkedIn lets a personal
  profile be written to but not read. The connector is instantiable, so a
  Company Page can later live on its own app. Authorizing needs `localhost`
  (LinkedIn only accepts `http://` there) and lasts 60 days without a refresh
  token.
- The connector detail shows each connector's state and version next to its
  tier ("Beta · v0.1.0"), as the connector guide already required and nothing
  displayed.
- GitHub 0.4.0: a public repository shows its stars on its card, and clicking
  them lists who starred it and when — a list GitHub no longer serves without
  a token. A "GitHub — estrellas" block ranks your public repositories by
  stars, or, scoped to one repository, lists the people who starred it. Forks
  and private repositories are left out: stars on either say nothing about
  your own public project. The sync stores the list, so drawing the block
  never calls GitHub; it costs one request per public repository that has any
  star.
- A connector declared by its manifest alone can name the API it talks to in
  `upstreamApi.baseUrl`, which its card shows as the endpoint.
- A block can say why it is empty instead of the generic "no synced data — hit
  Sync", which sent people to a sync that would change nothing.
- An issue opens the same way a pull request does, showing its description and
  its conversation — which is where an issue is actually decided — alongside
  its state, milestone, assignees and dates. Until now only pull requests
  expanded, and an issue row said no more than its title.
- A Home block lists open issues, and clicking one opens that detail in a modal
  rather than leaving for GitHub. Unlike the pull-request block this costs one
  new request per repository on each sync: nothing was fetching issues before.
- A repository has an Advisories tab reporting its security standing from the
  three places GitHub keeps it separately: the advisories the repository
  publishes about itself, its code scanning alerts, and its Dependabot alerts.
  Looking at only one is a false reassurance — a repository can have no
  Dependabot alerts and a hand-written critical advisory at the same time — so
  the three are shown together, ordered by severity rather than alphabetically.
  Each source is fetched independently and fails on its own: a token without
  access to one does not empty the other two, and "no access" is said
  differently from "nothing found". Clicking any of them opens what the row
  cannot hold: the CVSS score and vector, the CWEs, the affected versions, who
  reported it, and for a scanner finding the help text that says how to fix it
  along with the concrete finding rather than the rule's theory.
- A repository opened from Repos has Pull Requests and Issues tabs, and a pull
  request opens to show what the row cannot: whether it can actually be merged,
  its description, its checks one by one, its commits, and every changed file
  with its own `+/-`. A merged pull request is told apart from one closed
  without merging — GitHub marks both as closed and only `merged_at` separates
  them — and "able to merge" keeps the distinction GitHub's green label hides,
  between a clean merge, one with a check that is not green, and one blocked by
  reviews or branch rules. GitHub only for now: GitLab calls the same thing a
  merge request with a different response shape, and the tabs simply do not
  appear for a provider that has not been implemented.
- A Home block lists open pull requests, and clicking one opens that same
  detail in a modal instead of leaving for GitHub. It works on Boards and
  Dashboards too. Clicking a commit in the existing "recent commits" block now
  opens its own detail — full message, signature, changed files — the same way.
- A local branch can be deleted through the repository's git routes, alongside
  the checkout, pull and push already there. It runs `git branch -d` and never
  `-D`: the lowercase form makes git itself refuse a branch holding commits
  that exist nowhere else, so the operation cannot lose work — a guarantee git
  gives rather than a check of ours that would have to be remembered. Deleting
  the branch currently checked out is refused in plain words instead of
  through git's own cryptic error, and only local branches are touched: the
  remote belongs to everyone.
- A pull request can be merged through the `merge-pull-request` action. It is
  the connector's only destructive action: merging rewrites the target branch
  and no click undoes it, so the first call only records a pending request and
  reaches no provider until the Approval Center approves it. Passing the sha
  you believed you were merging makes GitHub refuse with a conflict if the
  branch moved while the request waited — which is the window approval opens.
- A pull request can be opened through the `create-pull-request` action. Both
  branches must be stated: guessing the target — "it will be main" — is how a
  pull request ends up opened against the wrong branch, and that is found out
  after somebody has already reviewed it.
- A pull request's title and description can be edited through the
  `update-pull-request` action. At least one of the two is required, and a call
  naming only the title sends only the title — filling in an empty body for
  convenience would wipe the description nobody asked to change. The body
  replaces rather than appends, because GitHub has no append and pretending
  otherwise invites losing text silently.
- A pull request can be approved from its modal. Approving is an Action
  Registry action with input and output schemas and a `write` effect, like
  every other remote mutation. The button is offered only while the pull
  request is open, and says so rather than offering a second identical review
  when one is already approved.
- Right-clicking a tab in a repository offers to move it left or right, with
  the order remembered per browser. It is the same menu the sidebar uses,
  extracted into one component so the two cannot drift apart.

- The sidebar answers a right-click on any entry with a menu to move it up or
  down and to hide it. It is a second door into what Settings → Navigation and
  each Board's "show in sidebar" toggle already did, so anything hidden from
  here can still be brought back from where it always lived: built-in sections
  from Settings, and a Board or Dashboard from its own editor. Ordering a Board
  or Dashboard is new — until now its place in the menu came from its place in
  the list that loaded it and could not be changed — and, like the order of the
  built-in sections, it is remembered per browser. An entry published by a
  connector keeps its position and visibility from the connector, and the menu
  says so rather than offering an action that would leave it unreachable.
- Home's "+ Block" menu opens on a search box, scrolls instead of growing, and
  keeps "new note" in view at the bottom. The menu listed every available block
  at full height, which a catalogue of any size makes unusable. Accents are
  ignored when matching, because block titles arrive from connectors with them
  and nobody types them when searching.

- An installed connector can ship its own documentation page. Anything under
  `<connector>/docs/` in the connector directory is indexed beside the
  application's own docs and appears as its own section, labelled with the name
  the connector gives itself. It is deliberately not merged into "Connectors":
  what you read there came with the connector rather than with Lintaya, and the
  tree should say so rather than leave it to be deduced. A connector with no
  docs contributes nothing, and no installed directory at all is the normal
  case.

- A connector installed outside this repository can now use the Connector SDK
  (ADR-014, prerequisite for Phase 3). It could not before: every packaged
  connector reaches the SDK by a relative path that only resolves under the
  tier folders shipped here, and shipping a copy of the SDK alongside the
  connector would have been worse than the broken path — the SDK fronts the
  process-wide secret store, so a copy would have built a second one and read
  secrets the host never wrote. The SDK now travels in the connector context
  the loader hands to every package, alongside `express`, which an installed
  connector cannot resolve either. Verified with six connectors loaded from a
  directory outside the repository, with both optional tiers removed from the
  tree: they register and mount their routes, and a context without the SDK
  fails loudly instead of silently finding something else.

- A connector can be installed without touching this repository (ADR-014
  Phase 2). Discovery now scans a user directory outside the working tree —
  `LINTAYA_CONNECTORS_DIR`, defaulting to `~/.lintaya/connectors/` — as well as
  the tier folders that ship here. Installing is copying or cloning a folder;
  removing is deleting it. That directory is flat, one folder per connector,
  and a manifest there points at its own folder rather than at a repository it
  cannot know the location of. A connector whose id collides with one Lintaya
  ships is refused outright, naming both manifests: letting a folder in a home
  directory quietly stand in for `github` is the kind of substitution nobody
  would notice. A missing directory, or a folder in it with no manifest, is
  ignored rather than treated as an error.
- vCenter now owns every vCenter route (ADR-014 Phase 1). Its live VM/Host
  projections and its on-demand diagnostics were core route modules that
  `server.js` imported and wired by hand, which is the reason core had to
  reference the package at all; both moved into the connector and register
  through its `register()` like any other. Fabric correlation kept a third
  reference the plan had not counted: the MAC indexes it joins against called
  the vCenter client directly. Core now owns only the join and asks a registry
  of workload sources, which vCenter joins when it loads — an install without
  the enterprise tier correlates fabric with every MAC unnamed instead of not
  correlating at all. VMs and Hosts are published by vCenter's manifest, so
  they leave the sidebar when that connection is disconnected, the way
  Containers already followed Portainer. No core file names an optional
  connector package any more, and the test that holds that line was tightened
  to say so.
- The server no longer needs the enterprise and development connector tiers to
  be present (ADR-014 Phase 0). Removing them used to stop it from booting:
  `server.js` imported the vCenter package directly and `core/actions/
  bootstrap.js` imported all thirteen connectors by path. Action registration
  and the scheduled-sync target list are now derived from the manifests, so a
  tier that is not installed simply contributes nothing, and the one remaining
  reference to vCenter resolves optionally — its absence is a missing feature,
  never a server that will not start. Deriving the sync list also fixed a
  drift the hand-kept version had: `lintaya-remote` and `outlook-local` were
  never scheduled at all. A connector that is not on the fast cadence, or
  whose sync route is shaped differently, now says so with `autoSync` in its
  own manifest instead of core knowing.
- The Boards page no longer invents rows. It showed five hardcoded example
  connectors whenever the module list was empty — not only while it loaded —
  so a fresh install advertised connectors it may not even ship, and the real
  empty state was never reached. The Calls badge likewise stops naming one
  provider: it takes the connection id from whichever connector publishes the
  Calls module, and asks for nothing when none does.
- Test scripts use globs instead of 95 hand-listed paths, so a new test file
  is picked up by being written, and a tier that is not installed no longer
  breaks `npm test`.

- Documentation for SSH and for how pages reach the sidebar, both of which had
  no written explanation. A new bilingual SSH guide (`docs/app/ssh/`) covers
  opening terminals from VMs, Devices, and Containers, concurrent sessions and
  server-side reattach, the replay buffer and idle timeout, how a password is
  resolved from the vault or the machine mapping, jump hosts, and the session
  transcripts the SSH Logs module reads. A new "Pages and modules" section in
  `ARCHITECTURE.md` maps every route to its component and file, and separates
  core pages from the ones a connector publishes — the view code always ships in
  `app/`; a connector only decides whether the page appears, which is why
  GitLab, GitHub, and Bitbucket all publish the same `ReposView`.
  Dashboards were documented but unreachable from the index and had no
  bilingual-pair record; both are fixed, along with the missing language
  switcher on that page. An acronym folder no longer renders as "Ssh" in the
  in-app documentation tab.

- The GitHub connector can create repositories
  (`POST /api/connectors/github/repositories`, and the `create-repository`
  action), so a new repository can be provisioned from Lintaya with the token it
  already holds instead of out-of-band. `private` is required and must be a
  boolean: the API refuses to infer visibility, because a public repository can
  be cloned, forked, and indexed before a mistake is noticed. The repository is
  created empty so existing history can be pushed into it, the connector log
  records the visibility in words, and the route never overwrites connection
  status — a rejected name says nothing about the health of the connection.

- Release management foundation: product candidate version 0.1.0-beta.1,
  root VERSION source, server alignment check, separate CLI SemVer, documented
  release process, and CI coverage for CLI checks.
- Connector secret store completed (SEC-004): a real Bitwarden adapter (one
  Secure Note per connection, reusing the Passwords module's vault session)
  joins the existing local AES-256-GCM store behind the same SecretStore
  boundary — `legacy` (plaintext KV), `local`, and `bitwarden` are all
  selectable via `LINTAYA_SECRET_STORE` without touching connector code.
  Every direct KV consumer of connector config (Repos providers, Portainer
  container inspection, live vCenter routes, vCenter diagnostics, the
  Bitwarden CLI sync's own re-auth) now reads through the store via a shared
  `getConnectorConfig(id)` helper instead of bypassing it, so `local`/
  `bitwarden` mode secrets reach every consumer, not just each connector's
  own routes. vCenter's own `/config`, `/test`, and `/sync` routes were also
  migrated — they predated `createConnectorStore` and read/wrote the
  password in plaintext directly, bypassing SEC-004 entirely even after the
  rest of the migration landed. Deleting a connection (base or extra
  instance) now also clears its secret-store entry — previously only its
  plaintext config was cleared, leaving an orphaned encrypted/Bitwarden
  record behind. Every async connector route handler across the 12
  connector packages that have secret fields is now wrapped with the SDK's
  new `guardAsyncRoute()`: Express 4 does not forward a rejected
  async-handler promise to error middleware, so a `vault-locked` throw from
  `store.getConfig()`/`setConfig()` (an expected, common state under
  `bitwarden` mode before the vault is unlocked) used to hang the request
  instead of returning 401 — this closes that gap for every connector's own
  routes without changing their business logic. `legacy` remains the default
  during the gradual migration.
- Lintaya brand system, light/dark assets and social media kit.
- Repository classification, GitOps inventory and analysis foundations.
- Community contribution, security, conduct and support policies.
- GitHub issue and pull-request templates.
- Continuous integration for supported Node.js versions and baseline secret
  detection.
- Dependabot configuration for npm and GitHub Actions.
- Apache License 2.0, NOTICE, and the initial open-core commercial model.
- Express `createApp()` foundation and port-free HTTP tests for liveness and authentication.
- Centralized runtime configuration, versioned SQLite migrations, and an extracted KV store.
- Visual Community, Enterprise, and In development classifications for connectors.
- Canonical connector folders by product tier, validated manifests, registry
  tests, and connector metadata in API responses.
- Modular GitHub connector package with its own REST client, Express routes,
  configuration schema, normalized models, and contract tests.
- Internal Connector SDK preview with shared HTTP error normalization, timeout/cancellation,
  storage-key helpers, public config filtering, and secret-safe logging.
- Modular GitLab connector package with paginated project discovery, normalized
  repository data, secret-safe lifecycle routes, schema, and contract tests.
- Modular Bitbucket Cloud and Server/Data Center connector package with safe
  pagination, bounded project enrichment, normalized repositories, lifecycle
  routes, schema, and contract tests.
- Modular Outline connector package with bounded collection/document
  pagination, secret-safe configuration, synchronization, and tested document
  read, create, update, and recoverable trash operations.
- Agentic Repository Workspace UX specification covering responsive panels,
  terminal, diffs, approvals, artifacts, accessibility, and a future Desktop HUD.
- Connector development guide and review checklist covering product tiers,
  naming, manifests, SDK usage, security, normalized models, UI, and testing.

### Removed

- Every hardcoded internal network inventory and personal identity left in the
  tree ahead of the public snapshot: the dead `VLAN_DATA` constant in the VMs
  module (392 real addresses, hostnames, admin accounts and people's names, no
  longer referenced since the IP reference view switched to `PUBLIC_VLAN_DATA`)
  and a sample hostname used as a form placeholder in Devices.

### Fixed

- Bitbucket Cloud could not connect when the Workspace field was left empty,
  even though the form called it optional. Atlassian removed
  `/2.0/user/permissions/repositories`, and the connection test, the status
  action and repository sync all fell back to it; with no workspace they now
  discover them through `/2.0/user/workspaces` and list repositories per
  workspace. The form also asked for a Bitbucket username and offered app
  passwords, both of which stopped working: it now asks for the Atlassian
  account email, explains how to create a scoped API token and which scopes it
  needs, and rejects a non-email username when saving.
- Connector failures no longer collapse into one hardcoded Spanish line. The
  Bitbucket and Portainer connectors tell rejected credentials apart from a
  missing scope and from a workspace that does not exist, and the server sends
  a stable code the interface translates when rendering, so the message follows
  the language setting and changes with it instead of staying frozen in
  whichever language it was stored in.
- A QR block appeared with a grey "?" avatar in the Blocks catalog and in the
  Board editor's block list, which also showed one for IA blocks: both lists
  drew every block through a connector logo, and these kinds have no connector.
- The Doctor's "Check again" looked like it did nothing. The check takes about
  two seconds and the only sign was the button's own label, so it now lights
  the same sweeping beam along the shell edge that a sync does, holds the busy
  state long enough to be seen, and dims the summary while those counts are
  still the previous ones.
- The Doctor's attention dot no longer appears on the sidebar's settings gear.
  It followed you from every screen for things that are not always a problem —
  a connector that fails its last test may be one nobody uses — so it now lives
  only beside the Doctor entry inside Settings.
- The install instructions use `npm ci --ignore-scripts`. Without it npm compiles
  better-sqlite3 from source, which fails on Windows without Visual Studio Build
  Tools and leaves `server/node_modules` empty.
- "Next" on paginated lists did nothing on the Blocks page. The page rebuilt its
  filtered list on every render, and pagination went back to the first page
  whenever the list's reference changed — in the same instant it had moved
  forward. Pagination now resets only when the rows themselves change, which
  fixes every list that shares it. The assistant button also sat on top of
  "Next"; the bar now leaves room for it.
- A connector known only from its manifest said "This connector has no
  available blocks" while declaring several, and its card showed no endpoint,
  last sync or item count.
- The link field placeholder in the Block Builder showed a raw Unicode escape
  code where an ellipsis belonged.
- Home no longer announces "No connectors configured" while connectors are
  connected and syncing. The line was chosen by whether vCenter specifically
  was configured, so every install without that one connector was told it had
  none at all.

- One page that fails no longer takes the application with it. A view throwing
  during render used to take down the whole React tree — a blank screen,
  including the Connectors page you would go to in order to disable whatever
  was at fault, with a reload as the only way out. Route content now renders
  inside an error boundary: the page that failed says so, the rest of the app
  stays up, and moving to another page recovers without reloading.
- A connector that only runs on one platform is no longer offered on the others.
  outlook-local drives the Outlook desktop app through PowerShell and COM and
  has always said so in its manifest, but nothing read the field: on Linux or
  macOS it loaded, mounted its routes and offered itself for configuration, then
  failed at the first call with a COM error that named nothing about the real
  reason. It is now left unmounted and unscheduled there, and its card explains
  what the machine would need instead of reading as merely disconnected.
- The sidebar no longer offers a page that no installed connector can fill. A
  core route owned by a connector — Passwords, Containers, VMs, Hosts,
  Llamadas, Correo, Repos <provider> — was hidden only while its connector was
  present and disconnected. A build that does not install the connector at all
  publishes no module, so there was nothing to hide against and the entry
  stayed, leading to a page that could never load. Such a route is now shown
  only while some available module publishes it.
- The Llamadas badge counted nothing. It looked for the connector publishing
  the Calls module by comparing a module route against `"calls"`, but a module
  route reads `module:<connector>:<module>`, so the match never succeeded and
  the count stayed at zero.
- Git operations on a local clone no longer report every failure as one opaque
  502 "Git operation failed". A diverged branch, a rejected push, a merge
  conflict, uncommitted local changes, a missing upstream, an empty commit,
  rejected credentials, an unreachable remote and a command timeout each get
  their own status and stable `GIT_*` code, so the UI can say what to do about
  it. Git's stderr is still never forwarded to the client - it runs with the
  provider token in `-c http.extraheader`, so the messages are fixed strings.

## Release links

Release comparison links will be added when the public repository URL and first
version tag are available.
