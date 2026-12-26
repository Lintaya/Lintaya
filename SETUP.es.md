# Instalar Lintaya

[English](SETUP.md) | Español

Esta guía inicia Lintaya en una computadora para desarrollo o un despliegue
privado por LAN/VPN. No despliega un servicio público multi-tenant. Lee
[SECURITY.es.md](SECURITY.es.md) antes de agregar credenciales reales.

## Requisitos previos

| Requisito | Por qué se necesita |
|---|---|
| Git | Obtener y actualizar el código fuente. |
| Node.js 22.12+ o 24 | Ejecutar el servidor y CLI; Node 24 es preferido. |
| npm | Instalar las dependencias incluidas del servidor. |
| Docker (opcional) | Ejecutar un servicio Bitwarden autoalojado. |
| Acceso de red (opcional) | Llegar a sistemas configurados mediante conectores. |

Instala con `npm ci --ignore-scripts`. better-sqlite3 trae binarios precompilados,
pero npm intenta compilarlo igualmente si los scripts están activos. En un equipo
Windows sin Visual Studio Build Tools eso falla y deja `node_modules` vacía. Detén
Lintaya antes de reinstalar.

## Iniciar un servidor local de desarrollo

```powershell
git clone <repository-url> lintaya
Set-Location lintaya\server
npm ci --ignore-scripts
npm run check
npm run dev
```

Abre http://localhost:3000. En el primer arranque, sin LINTAYA_TOKEN en el
entorno, el servidor genera un token de API aleatorio, lo imprime una vez y lo
guarda en server/.lintaya-token, que Git ignora. Pega ese valor en la aplicación
cuando pida el token de acceso. Ningún origen queda autenticado por defecto, ni
siquiera localhost.

## Crear una configuración local

Copia el ejemplo sin hacer commit del archivo resultante:

```powershell
Copy-Item start-dev.example.js start-dev.js
```

Deja LINTAYA_TOKEN comentado para conservar el token generado, o defínelo con un
valor robusto y único propio. El servidor se niega a arrancar si el token es uno
de los valores de ejemplo publicados en este repositorio y HOST no es loopback;
define un token único, o usa HOST=127.0.0.1 para una ejecución solo local.
Luego inicia el servidor:

```powershell
node .\start-dev.js
```

En el navegador, ingresa ese token en Settings cuando se solicite. El
almacenamiento del navegador es por origen: http://localhost:3000 y
http://localhost:3001 lo solicitan una vez para el mismo token de servidor. El
endpoint sin autenticación GET /api/health sirve para comprobar que el servidor
está activo; las rutas API autenticadas requieren Authorization: Bearer
<LINTAYA_TOKEN>.

No hagas commit de start-dev.js, personal-hq.db, exportaciones de vault, archivos
de respaldo, tokens o claves privadas.

## Definir la contraseña de aprobación

Aprobar una acción y exportar o restaurar un respaldo requieren una contraseña de
aprobación, distinta del token de API que también tienen los agentes y el CLI.
Hasta que la definas, esas operaciones se rechazan. Desde la raíz del
repositorio, en tu propia terminal:

```powershell
node server/set-approval-password.js
```

El comando pide al menos 8 caracteres y guarda solo un hash con sal en
server/.lintaya-approval, que Git ignora. Ejecútalo de nuevo para cambiar la
contraseña. Define LINTAYA_APPROVAL_FILE, tanto para el comando como para el
servidor, si quieres guardar el archivo en otro lugar. La aplicación pide la
contraseña cuando hace falta y la recuerda 15 minutos en esa pestaña.

No le des esta contraseña a un agente. Protege frente a un agente que solo tiene
el token de API; uno que pueda escribir archivos o ejecutar comandos con tu
usuario en el servidor podría reemplazar el archivo.

### Escribir a agentes en Herdr (opcional)

Activa Herdr en Conectores e inicia Lintaya con `LINTAYA_HERDR_CONTROL=1`.
Esta opción viene desactivada y es independiente de la terminal local. En localhost,
abre Agentes → Actividad → Escribir e introduce la contraseña de aprobación.
Las instrucciones pueden ejecutar código con tu usuario y la pantalla puede
contener secretos. Consulta la [guía de Herdr](server/connectors/community/herdr/README.es.md).

### Terminal en este equipo (opcional)

**Agentes → Terminal** abre una terminal dentro de Lintaya, en la carpeta que
elijas, para usar tú mismo codex u otro agente. Viene apagada, porque quien la
abra puede hacer en ese equipo todo lo que puede tu usuario. Para encenderla,
arranca el servidor con LINTAYA_LOCAL_TERMINAL=1.

- Abrirla pide la contraseña de aprobación. El token de API no basta, así que un
  agente conectado por MCP no puede abrirla.
- Solo se abre desde el equipo donde está Lintaya, en localhost. Si está en otro
  servidor, usa un túnel SSH: `ssh -L 3000:127.0.0.1:3000 tu-usuario@servidor`.
  Detrás de un proxy inverso sigue cerrada.
- Usa PowerShell en Windows y tu propio shell en Linux y macOS. Los ajustes y
  secretos de Lintaya quedan fuera de su entorno.
- Hay una sola terminal a la vez. Sigue funcionando si cambias de pantalla, y se
  cierra tras 4 horas sin nadie mirándola o cuando Lintaya se detiene.

Necesita el paquete opcional node-pty, que `npm ci --ignore-scripts` instala ya
compilado para Windows, macOS y Linux (glibc). Sin él, el resto de Lintaya
funciona igual.

## Configurar secretos de conectores

La configuración de conectores usa LINTAYA_SECRET_STORE. Conserva secretos fuera
del repositorio en todos los modos.

| Modo | Uso | Requisito |
|---|---|---|
| legacy | Compatibilidad con datos locales existentes. | Los secretos permanecen en KV local del conector. |
| local | Cifrar localmente campos secretos de conectores. | Define un LINTAYA_SECRET_KEY robusto. |
| bitwarden | Guardar secretos de conectores en una Secure Note de Bitwarden. | Usa VAULT_MODE=bitwarden y desbloquea el vault. |

Para local, define ambos valores antes de iniciar el servidor:

```powershell
$env:LINTAYA_SECRET_STORE = "local"
$env:LINTAYA_SECRET_KEY = "<strong-secret-kept-outside-git>"
node .\start-dev.js
```

La primera lectura de una conexión existente puede migrar sus campos secretos al
almacén configurado. Eliminar una conexión también borra sus secretos almacenados.
Un vault Bitwarden bloqueado impide las operaciones que necesitan esos secretos
hasta que se desbloquea.

## Opcional: Bitwarden

Bitwarden es opcional. El ejemplo predeterminado se ejecuta con VAULT_MODE=demo;
todas las demás funciones locales se pueden desarrollar sin un vault.

Para un vault autoalojado, configura el directorio separado bitwarden/ con su
archivo de entorno de ejemplo y sigue la guía oficial de hosting de Bitwarden.
Luego define VAULT_MODE=bitwarden, BW_CLIENTID y BW_CLIENTSECRET en start-dev.js,
que está ignorado por Git. Nunca pongas esos valores en control de código fuente
o un issue público.

## Respaldar y mover una instancia local

Usa **Settings → Backups** para crear un respaldo cifrado .lhq y restaurarlo en
el servidor destino. Cada servidor tiene su propia contraseña de aprobación, que
no forma parte del respaldo. El respaldo puede contener datos de Lintaya y valores de
conectores configurados, por lo que solo debe transferirse por un canal cifrado
confiable y conservar su contraseña por separado.

No copies manualmente una base SQLite activa, sus archivos -wal/-shm, ni un
volumen Bitwarden activo. Detén primero el servicio relevante o usa el proceso
lógico de exportar/importar del producto. Un respaldo .lhq no incluye una
contraseña maestra de Bitwarden, una sesión de vault desbloqueada, clones locales
de repositorios ni material de recuperación de cuentas de terceros.

## Verificar y solucionar problemas

```powershell
Invoke-WebRequest http://localhost:3000/api/health | Select-Object -Expand Content
Set-Location ..\cli
node bin/lintaya.js health --url http://localhost:3000
```

Si un conector no puede llegar a un proveedor, verifica su URL, credenciales,
acceso de red o VPN y estado en la app. Si una operación reporta vault-locked,
desbloquea Bitwarden en el módulo Passwords e inténtalo de nuevo. No pegues
tokens, hostnames privados ni respuestas completas de diagnóstico en issues
públicos.
