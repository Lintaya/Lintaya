# LinkedIn

[English](linkedin.md) | Español

`linkedin` — Comunitario, ciclo de vida `beta`, instanciable. Publica en tu perfil
personal de LinkedIn desde un bloque. LinkedIn no ofrece una forma abierta de leer
tu feed, tus estadísticas ni tus mensajes, así que Lintaya solo muestra lo que
publicó por su cuenta.

## Configuración

| Campo | Obligatorio | Secreto | Descripción |
|---|---|---|---|
| `clientId` | Sí | No | Client ID de tu app en el portal de desarrolladores de LinkedIn. |
| `clientSecret` | Sí | Sí | Client Secret principal de la misma app. Déjalo vacío al editar para conservar el guardado. |
| `headline` | No | No | Tu titular de LinkedIn, usado solo en la vista previa. |

1. Crea una app en el [portal de desarrolladores de LinkedIn](https://www.linkedin.com/developers/apps).
   LinkedIn pide vincularla a una página de empresa que administres.
2. Añade los productos *Sign In with LinkedIn using OpenID Connect* y *Share on
   LinkedIn*.
3. En **Auth**, registra la URL de redirección
   `http://localhost:3000/api/connectors/linkedin/oauth/callback`, con tu propio
   puerto. LinkedIn acepta `http://` solo para `localhost`, así que autoriza desde
   el equipo donde corre Lintaya.
4. Guarda el Client ID y el Client Secret en Lintaya y pulsa **Conectar con
   LinkedIn**. La contraseña la escribes en la página de LinkedIn.

La autorización dura normalmente 60 días. El panel avisa 10 días antes de que
caduque.

## Capacidades

`profile.read`, `posts.create`, `posts.delete`

## Acciones

Registradas en el Action Registry (ADR-011): `publish-post` (escritura) y
`delete-post` (**destructiva** — crea una solicitud `pending-approval` y solo
elimina la publicación cuando una persona local la aprueba en Approval Center).

## Integración con el dashboard

Cuatro blocks del Home: **account**, **pending**, **activity** y **published**.
Cada publicación es un bloque propio, creado en el Block Builder. Publicar como
página de empresa, las imágenes y las publicaciones programadas aún no están
disponibles.
