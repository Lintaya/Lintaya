# Herdr

[English](README.md) | Español

Comunidad · Beta · Apache-2.0 · v0.1.0 · `agents.read`

En **Conectores → Nueva conexión → Herdr**, pulsa **Activar** y luego **Probar**. Abre **Agentes → Actividad** para ver los agentes del equipo que ejecuta Lintaya. Desactivar la conexión impide nuevas lecturas. Hay una sola conexión y viene desactivada. Al activarla, los usuarios con acceso a la API pueden ver nombres, carpetas y pestañas.

## Instalación local

Abre Herdr sin elevación con el mismo usuario del sistema que ejecuta Lintaya. No requiere cuenta en la nube, credenciales, red ni TLS. El operador puede fijar una ruta absoluta en `LINTAYA_HERDR_BIN` en el entorno del servidor. En su ausencia se busca primero en Windows en `%LOCALAPPDATA%\Programs\herdr-core\hc.exe`, después en `~/.local/bin` y por último en PATH. En Windows se usa hc.exe. La configuración solo admite el booleano `enabled`. Lintaya elimina sus variables privadas del entorno del proceso hijo.

| Operación | Efecto | Parámetros | Reversibilidad |
| --- | --- | --- | --- |
| Listar terminales locales | lectura | `hc server status --json` y después `hc ls --json`, fijos | Sin cambios |
| Leer el manual de hc | lectura | `hc --skill` fijo, o `hc <comando> --help` para un comando de la lista | Sin cambios, no arranca Herdr |

`hc ls` arranca Herdr si está cerrado, así que Lintaya consulta antes el estado. La sincronización automática omite este conector. La lista excluye pantallas, argumentos y títulos. El límite es de cinco segundos y 256 KiB. Cada proceso comparte una sola consulta en curso y conserva en memoria el resultado o error dos segundos. No hay paginación. Actividad actualiza cada cinco segundos mientras está visible.

## API autenticada v1

Las rutas parten de `/api/connectors/herdr` y requieren autenticación Bearer. Los agentes envían `X-Actor` y consultan el contexto de la conexión antes de editar su configuración.

| Método y ruta | Resultado |
| --- | --- |
| GET /config | Indicadores enabled y configured |
| POST /config | Solo admite `{"enabled":true}` o `{"enabled":false}` |
| GET /agents | enabled, available, agents, checkedAt (ISO), errorCode, control { enabled, local } |
| POST /test y POST /sync | Misma lectura, estado y latencia. Devuelve 400 si está desactivado y 502 si falla el proveedor |

Las acciones de lectura `status` y `sync` reciben un objeto vacío y devuelven el modelo de [actions.js](actions.js). Solo se incluyen terminales activas con estado o cliente reconocido. Cada registro contiene address, name, client, folder, status y where. El directorio personal se abrevia con ~. Sin estado se muestra Iniciando y los valores imprevistos quedan como desconocidos. Un programa que publique estado puede aparecer como agente. La lista no se guarda en disco. Los errores distinguen falta de instalación, acceso denegado, falta de respuesta y formato inválido.

La acción de lectura `guide` devuelve el manual de la versión instalada, por `topic` o por `command`. Los clientes MCP reciben estas acciones como `herdr_status`, `herdr_sync` y `herdr_guide`. Con la conexión activa, el Asistente integrado puede listar los agentes y leer el manual. En ese caso, los nombres, carpetas y estados llegan al proveedor de IA que tenga configurado. Ninguno puede enviar, abrir ni cerrar nada. En los clientes compatibles con MCP Apps, `herdr_sync` muestra además una [tarjeta](../../../mcp-cards/agents.html) con el estado de cada agente y un botón para actualizarla.

## Panel local opcional

Inicia Lintaya con `LINTAYA_HERDR_CONTROL=1`, activa la conexión y pulsa **Escribir** en Actividad. El control viene apagado. Cada petición del panel requiere autenticación de API, localhost sin proxy y una sesión de aprobación humana. La pantalla puede contener secretos. Una instrucción puede ejecutar código con la cuenta del agente. Evita escribir secretos porque las instrucciones pasan por los argumentos del proceso local y pueden permanecer en Herdr.

Las rutas siguientes parten de `/agents/:address` con una dirección local como `t2`. Solo admiten agentes activos reconocidos. El control queda fuera de MCP y del catálogo de acciones.

| Método y sufijo | Efecto local y parámetros |
| --- | --- |
| GET | Lee createdMs, status, kind y turn |
| GET /screen | Lee hasta 200 líneas de historial y la pantalla, con un máximo de 40 000 caracteres finales de texto plano. El panel envía createdMs para detectar cambios de terminal |
| POST /send | Envía una línea de 1 a 2000 caracteres en text con createdMs y un UUID en requestId |
| POST /submit | Envía el borrador existente una sola vez con createdMs, otro requestId y el sendId anterior |
| POST /interrupt | Solicita interrumpir un turno en curso tras confirmar, con createdMs. Devuelve outcome |

El panel se actualiza cada dos segundos mientras está visible y borra la pantalla al caducar la aprobación. Lintaya excluye del registro de actividad las pantallas, instrucciones y carpetas. Enviar e interrumpir pueden tener efectos irreversibles. Interrumpir no deshace el trabajo.

El protocolo sigue hc 0.1.23. Solo idle y done admiten texto. La CLI permite exigir idle, pero en done el estado puede cambiar tras la última comprobación. Resuelve permisos, inicios de sesión y preguntas en Herdr. Un envío espera hasta 75 segundos sin reintentos automáticos. Solo started verdadero confirma el inicio. Que aumente el turno indica que terminó, sin garantizar el éxito. Tras un envío sin confirmar, no se acepta otro mensaje hasta que confirmes que la caja del agente está vacía, porque los dos textos se unirían. Solo se envía texto si el programa en primer plano es ese agente; si ya se cerró, o Herdr no puede mostrarlo (como en una terminal reanudada), no se envía nada. La lista de Actividad no hace esta comprobación, así que un agente cerrado puede seguir apareciendo como libre. Ante un envío sin confirmar, usa **Pulsar Enter** solo si ves tu borrador intacto. El servidor comprueba el agente y el turno, pero no puede verificar el contenido del borrador. Los últimos 100 identificadores y resultados se guardan en memoria y se pierden al reiniciar.

## Pruebas y soporte

Ejecuta `npm run test:connectors` desde server. Las pruebas simulan la CLI. No se ha certificado una versión real. Antes de promoverlo hay que validar el formato JSON y los permisos en cada sistema. Informa de incompatibilidades en el repositorio con ejemplos sin datos privados. Para vulnerabilidades sigue [SECURITY.md](../../../../SECURITY.md).
