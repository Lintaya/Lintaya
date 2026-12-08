# Cloudflare

[English](cloudflare.md) | Español

`cloudflare` — Comunitario, ciclo de vida `beta`, instanciable. Lee Cloudflare
Web Analytics (visitas, páginas vistas, páginas más vistas, referentes y países)
de todos los sitios de una cuenta, para ver quién visita tus sitios sin abrir el
panel de Cloudflare.

## Configuración

| Campo | Obligatorio | Secreto | Descripción |
|---|---|---|---|
| `accountId` | Sí | No | Account ID (32 caracteres), de la URL del panel o del resumen de la cuenta. |
| `apiToken` | Sí | Sí | Token de API con **Account Analytics: Read** sobre esa cuenta. Déjalo vacío al editar para conservar el guardado. |

Crea el token en *My Profile → API Tokens → Create Token → Custom token*, con el
único permiso *Account → Account Analytics → Read*, limitado a la cuenta. No
hace falta ningún permiso de zona: los sitios se agrupan por host, así que
funciona con sitios que pasan por el proxy de Cloudflare y con los que solo
llevan el beacon de Web Analytics.

## Capacidades

`web-analytics.read`

## Acciones

Registradas en el Action Registry (ADR-011): `status`, `sync` (últimos 7 días)
y `web-analytics` (lectura; `days` hasta 30 y un `host` opcional).

## Integración con el dashboard

Dos blocks del Home: **visitas por sitio** y **páginas más vistas**, ambos del
último sync (7 días). `GET /api/connectors/cloudflare/web-analytics?days=30&host=…`
lee otro rango en vivo sin tocar lo sincronizado.
