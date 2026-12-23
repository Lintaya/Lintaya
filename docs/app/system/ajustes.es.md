# Ajustes

[English](ajustes.md) | Español

Abre **Ajustes** con el botón de engranaje al pie de la barra lateral. La página
agrupa preferencias de cuenta, comportamiento de la aplicación,
sincronización del servidor, respaldos e información de la instancia.

## Cuenta

### Perfil

Configura el nombre y el rol que aparecen al pie de la barra lateral. El
**token de API** se usa en este navegador como `Authorization: Bearer` para las
solicitudes protegidas. El servidor no devuelve el token. **Cerrar sesión** lo
elimina de este navegador; no borra datos del servidor.

### Asistente IA

Configura el proveedor que usa el Asistente. Según el proveedor, el formulario
puede incluir clave de API, URL base, modelo y credenciales opcionales. El
servidor puede resolver la configuración mediante LiteLLM, un endpoint
compatible con OpenAI, Ollama, opencode u otro proveedor compatible. Guardar
aplica la configuración de inmediato; quitar elimina la configuración guardada.

La insignia del Asistente dice si ese proveedor responde: **En línea**, **Sin
conexión**, **Comprobando**, o **Sin comprobar** cuando Lintaya no tiene forma de
verificarlo antes del primer mensaje.

## Aplicación

### Apariencia

Elige modo oscuro, color de acento, tipografía y barra lateral amplia o
compacta. Estas preferencias se guardan en este navegador y se aplican de
inmediato.

### Idioma

Selecciona el idioma de la interfaz. Cambia etiquetas de menú, controles y
mensajes integrados; la documentación proporcionada por cada conector puede
tener una disponibilidad de traducción distinta.

### Navegación

Muestra u oculta enlaces de la barra lateral y cambia su orden. Los enlaces
siguen disponibles desde Ajustes aunque estén ocultos en la barra principal.
Los controles de grupo expanden o pliegan un grupo; mover un elemento cambia su
orden dentro de la aplicación.

### Vistas

Selecciona el diseño predeterminado de la lista de VMs: tabla, tarjetas o
cuadrícula compacta. Solo cambia la presentación; no modifica el inventario
guardado.

### Builder

Permite o bloquea los códigos QR dinámicos, desactivados por defecto, y define la
URL base pública que usan sus enlaces cortos. Si esa URL apunta a localhost o a
una red privada, Lintaya te avisa, porque un teléfono externo no podrá abrirla.
Consulta [Códigos QR](../block/qr.es.md).

## Sistema

### Doctor

Abre **Sistema > Doctor** para consultar los grupos Programas, Módulos y
Lintaya, con los problemas primero en cada grupo. Cada fila muestra un estado
textual, la versión detectada cuando está disponible, los usos y cómo reparar
el problema. **Copiar** copia el comando sugerido; nunca lo ejecuta. Detén
Lintaya antes de reinstalar dependencias.

**Revisar de nuevo** ejecuta el diagnóstico de solo lectura y muestra la hora
de la última revisión. También se revisa poco después del inicio y cada 15
minutos. Durante el sondeo normal, el navegador lee el informe guardado como
máximo una vez cada tres minutos. Doctor nunca instala, configura, inicia sesión,
desbloquea ni sincroniza. Las filas de conectores resumen la última prueba o
sincronización guardada, sin contactar proveedores. Los conectores sin configurar
comparten una sola fila. La fila de Bitwarden además
lee el estado del CLI y la salud del servidor, sin cambiar la sesión de la
bóveda. Un programa opcional ausente y una bóveda normalmente bloqueada no
encienden los puntos accesibles de atención de Doctor ni del engrane de Ajustes.

El informe revisa Git, VS Code, Python, el CLI de Bitwarden incluido o global,
la compatibilidad de Node.js, la contraseña de aprobación y las versiones de
paquetes instalados contra el archivo de bloqueo del servidor. Ignora paquetes
opcionales o de otras plataformas que se hayan omitido. Los informes viven en
memoria y excluyen credenciales, rutas personales y errores sin procesar. Si el
servidor todavía no tiene estas rutas, el panel pide reiniciar Lintaya.

**Avisarme de nuevas versiones** está desactivado por defecto. Al activarlo,
Doctor consulta a GitHub como máximo una vez por hora si se publicó un Lintaya
más reciente, y muestra una advertencia si lo hay. GitHub ve la IP pública de
este equipo. Lintaya nunca se actualiza solo.

### Sincronización

La sincronización automática se ejecuta en el servidor, no en el navegador.
Puedes activarla o desactivarla y definir el intervalo rápido para la mayoría
de conectores o el intervalo lento para la sincronización pesada de vCenter.
Un conector puede definir su intervalo efectivo desde su panel de detalle.

### Respaldos

Exporta un respaldo cifrado `.lhq` con los datos principales, la configuración
de conectores, los enlaces QR dinámicos y los ajustes de repositorios. La contraseña debe tener al menos
12 caracteres y Lintaya nunca la guarda. La contraseña maestra y la sesión de
Bitwarden no se exportan.

Exportar y restaurar también piden la contraseña de aprobación, que defines en la
terminal del servidor. Consulta
[SETUP.es.md](../../../SETUP.es.md).

Restaurar reemplaza los datos actuales. Antes de restaurar, Lintaya crea un
punto de recuperación cifrado en el servidor y bloquea el vault. Escribe
`RESTAURAR` para confirmar el reemplazo irreversible y reinicia Lintaya después
de restaurar correctamente.

Los respaldos creados con 0.1.0-beta.2 o anterior no contienen los enlaces QR
dinámicos. Restaurar uno conserva los enlaces que ya tenga ese servidor; para
llevar tus enlaces a otro equipo, exporta un respaldo nuevo.

## Información

### Acerca de

Muestra la versión activa de Lintaya, la capacidad del protocolo remoto y la
información sobre conexiones remotas. Al probar una instancia remota, compara
su versión con la esperada antes de enviar cambios.

## Qué hace cada control

### Acciones de Perfil

- **Nombre** cambia el nombre y las iniciales del avatar que aparecen en la
  barra lateral.
- **Rol** cambia el texto que aparece debajo del nombre.
- **Cerrar sesión** borra el token de API de este navegador y recarga el acceso.
  No borra datos del servidor; tendrás que escribir el token otra vez.

### Detalles del Asistente IA

Los proveedores compatibles son **Anthropic (Claude)**, **OpenAI**,
**opencode**, **Ollama**, **OpenAI-compatible** y **LiteLLM proxy**. Anthropic
ofrece actualmente `claude-haiku-4-5` y `claude-sonnet-4-5`; OpenAI ofrece
`gpt-4o-mini` y `gpt-4o`. Ollama, opencode, LiteLLM y los endpoints compatibles
obtienen sus modelos del servidor: escribe una URL base y pulsa **Buscar
modelos**, o escribe manualmente el identificador.

Usa la clave de API correspondiente para Anthropic u OpenAI. Ollama usa por
defecto `http://127.0.0.1:11434/v1`; opencode normalmente usa
`http://127.0.0.1:4096` y puede requerir usuario/contraseña. LiteLLM y otros
servicios compatibles necesitan su propia URL base y credenciales. Las claves
guardadas se ocultan y nunca se devuelven al navegador. **Guardar** aplica la
selección; **Quitar** elimina la configuración guardada.

### Acciones de Apariencia, Navegación y Vistas

Puedes elegir Azul, Cian, Violeta, Naranja, Verde o Rojo; Geist, IBM Plex o
System UI; y una barra lateral amplia o compacta. Activa o desactiva cada
enlace, usa arriba/abajo para ordenarlo o pliega un grupo completo. Ocultar un
enlace no elimina su ruta ni sus datos. Para las VMs elige **Tabla**,
**Tarjetas** o **Cuadrícula**; solo cambia la presentación.

### Acciones de Sincronización

Usa **Activada** para pausar la sincronización programada sin impedir la manual.
El intervalo rápido acepta de 1 a 180 minutos y el intervalo lento de vCenter de
1 a 360 minutos. La pantalla muestra el intervalo efectivo de cada conector y
si tiene una excepción propia.

### Acciones de Respaldos

Para exportar, escribe una contraseña de al menos 12 caracteres y pulsa
**Descargar `.lhq`**. Para restaurar, selecciona el archivo `.lhq`, introduce su
contraseña, escribe `RESTAURAR` y pulsa **Restaurar datos**. Restaurar reemplaza
los datos actuales, crea primero un punto de recuperación y bloquea el vault;
trátalo como una operación destructiva.
