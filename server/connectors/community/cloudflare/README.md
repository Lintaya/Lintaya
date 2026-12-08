# Cloudflare connector

Reads Cloudflare Web Analytics for every site of an account: visits, page
views, top pages, referrers and countries.

## Configuration

| Field | Secret | Notes |
|---|---|---|
| `accountId` | no | The 32-character account ID. |
| `apiToken` | yes | Custom API token with *Account → Account Analytics → Read* on the account. |

`GET /config` answers `{ configured, accountId, hasApiToken }` and never the
token. Saving again with an empty `apiToken` keeps the stored one.

### Why only "Account Analytics: Read"

Data comes from the GraphQL Analytics API dataset
`rumPageloadEventsAdaptiveGroups`, grouped by `requestHost`. Listing the Web
Analytics sites themselves would need another permission, and the host is what
a person recognises anyway. It also covers both kinds of Web Analytics site:
sites proxied by Cloudflare (automatic setup) and sites that only carry the
beacon (manual setup, e.g. a site served by another CDN).

## Routes

| Route | What it does |
|---|---|
| `POST /test` | `GET /user/tokens/verify`, then a 1-day analytics query: proves the token is active **and** can read analytics. |
| `POST /sync` | Last 7 days, stored as connector data. Answers `{ sites, visits, pageViews, days }`. |
| `GET /web-analytics?days=&host=` | Live read, 1–30 days (default 7), optionally one host. Does not touch the synced data. |
| `GET /blocks/visits-by-site` | Home block: one row per host, visits as badge. |
| `GET /blocks/top-pages` | Home block: most viewed pages. |

## Actions

`status` (read), `sync` (write: updates the cached data) and `web-analytics`
(read; `days` 1–30, optional `host`).

## Errors

GraphQL answers `200` even when a query fails; the `errors` array is turned
into a thrown error, so a token without permission never reads as "0 visits".
A token Cloudflare reports as not `active` is `connectors.cloudflare.tokenRejected`;
a permission or account problem is `connectors.cloudflare.permissionDenied`.
Messages are redacted with the token before they reach logs or responses.

## Limits

- Web Analytics data is sampled by Cloudflare (*adaptive* datasets); the
  numbers match the dashboard, not raw server logs.
- Range is capped at 30 days.
- Up to 100 hosts, 20 top pages, 10 referrers and 10 countries per query.

Run `npm run test:connectors` from `server/` after any change.
