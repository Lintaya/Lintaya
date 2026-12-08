# Cloudflare

English | [Español](cloudflare.es.md)

`cloudflare` — Community, `beta` lifecycle, instantiable. Reads Cloudflare Web
Analytics (visits, page views, top pages, referrers and countries) for every
site of an account, so you can see who visits your sites without opening the
Cloudflare dashboard.

## Configuration

| Field | Required | Secret | Description |
|---|---|---|---|
| `accountId` | Yes | No | Account ID (32 characters), from the dashboard URL or the account overview. |
| `apiToken` | Yes | Yes | API token with **Account Analytics: Read** on that account. Leave empty when editing to keep the saved one. |

Create the token under *My Profile → API Tokens → Create Token → Custom token*,
with the single permission *Account → Account Analytics → Read*, scoped to the
account. No zone permission is needed: sites are grouped by host, so it works
for sites served through Cloudflare's proxy and for sites that only carry the
Web Analytics beacon.

## Capabilities

`web-analytics.read`

## Actions

Registered in the Action Registry (ADR-011): `status`, `sync` (last 7 days)
and `web-analytics` (read; `days` up to 30 and an optional `host`).

## Dashboard integration

Two Home blocks: **visits by site** and **top pages**, both from the last sync
(7 days). `GET /api/connectors/cloudflare/web-analytics?days=30&host=…` reads
another range live without touching the synced data.
