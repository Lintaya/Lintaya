# LinkedIn

English | [Español](linkedin.es.md)

`linkedin` — Community, `beta` lifecycle, instantiable. Publishes posts to your
personal LinkedIn profile from a block. LinkedIn offers no open way to read your
feed, statistics or messages, so Lintaya only shows what it published itself.

## Configuration

| Field | Required | Secret | Description |
|---|---|---|---|
| `clientId` | Yes | No | Client ID of your app in the LinkedIn developer portal. |
| `clientSecret` | Yes | Yes | Primary Client Secret of the same app. Leave empty when editing to keep the saved one. |
| `headline` | No | No | Your LinkedIn headline, used only by the post preview. |

1. Create an app in the [LinkedIn developer portal](https://www.linkedin.com/developers/apps).
   LinkedIn asks you to link it to a Company Page you administer.
2. Add the products *Sign In with LinkedIn using OpenID Connect* and *Share on
   LinkedIn*.
3. Under **Auth**, register the redirect URL
   `http://localhost:3000/api/connectors/linkedin/oauth/callback`, with your own
   port. LinkedIn accepts `http://` only for `localhost`, so authorize from the
   machine that runs Lintaya.
4. Save the Client ID and Client Secret in Lintaya and press **Connect
   LinkedIn**. You type your password on LinkedIn's own page.

Authorization normally lasts 60 days. The panel warns you 10 days before it
expires.

## Capabilities

`profile.read`, `posts.create`, `posts.delete`

## Actions

Registered in the Action Registry (ADR-011): `publish-post` (write) and
`delete-post` (**destructive** — creates a `pending-approval` request and only
deletes the post after a local human approves it in Approval Center).

## Dashboard integration

Four Home blocks: **account**, **pending**, **activity** and **published**. Each
post is a block of its own, created in the Block Builder. Publishing as a Company
Page, images and scheduled posts are not available yet.
