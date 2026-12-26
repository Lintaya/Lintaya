// Tools the built-in Assistant (server/routes/ai-settings.js) can call to
// create real Boards/Dashboards/Blocks instead of only talking about them.
//
// Split the same way the Action Registry classifies `effect` (AGENT-001,
// ADR-011) — "read" vs "write", not connector-specific here since these are
// Lintaya's own objects, not connector actions:
//   - read tools run immediately, server-side, and their result goes back to
//     the model in the same turn (see the tool loop in ai-settings.js).
//   - write tools never execute on their own. /api/chat files a pending
//     request in the Approval Center (SEC-003) and returns a `toolProposal`
//     over SSE instead of running the handler; the client shows a
//     confirm/cancel card, and only POST /api/approvals/:id/approve (after
//     the human resolves it) actually calls the write handler below — see
//     server/routes/approvals.js's ASSISTANT_CONNECTOR_TYPE_ID branch.
//
// The create* handlers here are the SAME functions server/routes/*.js use
// for the equivalent REST route (createBoardRecord, createDashboardRecord,
// createCustomBlockRecord) — one shape/validation, reused, not reimplemented
// for the Assistant.
const { listConnectorBlocks } = require("../connectors/registry");
const { createBoardRecord } = require("../routes/module-pages");
const { createDashboardRecord } = require("../routes/dashboards");
const { createCustomBlockRecord } = require("../routes/custom-blocks");
const ZoneTree = require("../../app/zone-tree.js");
const QRPayload = require("../../app/qr-payload.js");

const TOOL_DEFS = [
  {
    name: "list_boards",
    kind: "read",
    description: "Lista los Boards existentes (id, título, cantidad de blocks). Usar antes de crear un Dashboard o para no crear un Board duplicado.",
    inputSchema: { type: "object", properties: {}, required: [] },
  },
  {
    name: "list_dashboards",
    kind: "read",
    description: "Lista los Dashboards existentes (id, título, títulos de los Boards que contiene).",
    inputSchema: { type: "object", properties: {}, required: [] },
  },
  {
    name: "list_connector_blocks",
    kind: "read",
    description: "Lista los blocks de conector disponibles (ej. gitlab.recent-commits) — solo de conectores ya configurados — para usar en add_connector_block.",
    inputSchema: { type: "object", properties: {}, required: [] },
  },
  {
    name: "list_custom_blocks",
    kind: "read",
    description: "Lista los Blocks personalizados existentes (id, título, tipo y formato) para reutilizarlos en un Board sin inventar ids.",
    inputSchema: { type: "object", properties: {}, required: [] },
  },
  {
    name: "create_board",
    kind: "write",
    description: "Crea un Board nuevo con uno o más Blocks ya existentes (ids de list_connector_blocks, o recién creados con create_content_block/add_connector_block). Todos los blocks quedan en una sola zona; el usuario puede reorganizarlos después en Board Builder.",
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string", description: "Título del Board" },
        icon: { type: "string", description: "Nombre de ícono opcional" },
        blockIds: { type: "array", items: { type: "string" }, description: "Ids de Block a colocar, ej. [\"gitlab.recent-commits\", \"custom-1234\"]" },
      },
      required: ["title"],
    },
  },
  {
    name: "create_content_block",
    kind: "write",
    description: "Crea un Block de contenido — texto redactado por el Asistente en Markdown o HTML — para notas, runbooks, resúmenes, etc. No involucra ningún conector.",
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string" },
        format: { type: "string", enum: ["md", "html"], description: "Por defecto md" },
        content: { type: "string", description: "El contenido en sí, ya redactado" },
      },
      required: ["title", "content"],
    },
  },
  {
    name: "create_qr_block",
    kind: "write",
    description: "Crea un Block QR estático. Elegí contentType y pasá solo los campos de ese tipo; Lintaya arma el texto estándar que leen las cámaras de iOS y Android (con su escapado), así que nunca escribas vos el payload WIFI:/vCard/VEVENT. Tipos: text (texto o URL), wifi (red Wi-Fi), contact (vCard 3.0), email (mailto:), phone (tel:), sms (SMSTO:), location (geo:), event (iCalendar VEVENT). Un QR de wifi lleva la contraseña legible dentro del código: avisale al usuario antes de proponerlo. Los QR dinámicos (enlace corto reapuntable) solo se crean desde Blocks → + New block.",
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string", description: "Título del Block" },
        description: { type: "string", description: "Descripción opcional" },
        contentType: { type: "string", enum: QRPayload.TYPES, description: "Qué hace el teléfono al escanearlo" },
        fields: {
          type: "object",
          description: "Campos del contentType elegido. text: text. wifi: ssid, auth (WPA | WEP | nopass; por defecto WPA), password (obligatoria salvo nopass), hidden. contact: firstName, lastName, org (al menos uno), phone, email, url. email: to, subject, body. phone: number. sms: number, message. location: lat (-90 a 90), lng (-180 a 180). event: title, start y end como AAAA-MM-DDTHH:MM en hora local sin zona (end opcional, no anterior a start), location.",
          properties: {
            text: { type: "string" },
            ssid: { type: "string" }, auth: { type: "string", enum: ["WPA", "WEP", "nopass"] }, password: { type: "string" }, hidden: { type: "boolean" },
            firstName: { type: "string" }, lastName: { type: "string" }, org: { type: "string" }, phone: { type: "string" }, email: { type: "string" }, url: { type: "string" },
            to: { type: "string" }, subject: { type: "string" }, body: { type: "string" },
            number: { type: "string" }, message: { type: "string" },
            lat: { type: "string" }, lng: { type: "string" },
            start: { type: "string" }, end: { type: "string" }, location: { type: "string" },
          },
        },
        logo: { type: "string", description: "brand (marca Lintaya, por defecto), none, o la clave de un ícono: wifi, user, mail, phone, location, calendar, link, lighthouse, heart, star…" },
      },
      required: ["title", "contentType", "fields"],
    },
  },
  {
    name: "add_connector_block",
    kind: "write",
    description: "Agrega un Block que muestra datos en vivo de un conector ya configurado. Usar list_connector_blocks primero para conseguir un connectorId/blockId válido.",
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string" },
        connectorId: { type: "string" },
        blockId: { type: "string" },
        limit: { type: "number", description: "Cantidad de items a mostrar; por defecto 10" },
      },
      required: ["title", "connectorId", "blockId"],
    },
  },
  {
    name: "create_dashboard",
    kind: "write",
    description: "Crea un Dashboard — un contenedor de Boards organizados como tabs. Usar list_boards primero para conseguir ids reales.",
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string" },
        icon: { type: "string" },
        boardIds: { type: "array", items: { type: "string" }, description: "Ids de Boards a incluir, en el orden en que deben aparecer" },
      },
      required: ["title"],
    },
  },
  {
    name: "create_dashboard_bundle",
    kind: "write",
    description: "Crea o actualiza en una sola propuesta aprobable un Dashboard completo: redacta Blocks de contenido, crea cada Board con sus Blocks distribuidos en zonas y finalmente enlaza los Boards al Dashboard. Usar cuando el usuario pide la jerarquía completa; evita encadenar ids entre varias aprobaciones.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        dashboardId: { type: "string", description: "ID real de un Dashboard existente que se debe actualizar; omitir para crear uno nuevo" },
        title: { type: "string", description: "Título del Dashboard" },
        icon: { type: "string", description: "Ícono opcional del Dashboard" },
        showInSidebar: { type: "boolean", description: "Visibilidad del Dashboard en el sidebar; por defecto true" },
        boards: {
          type: "array",
          minItems: 1,
          maxItems: 12,
          items: {
            type: "object",
            additionalProperties: false,
            properties: {
              title: { type: "string", description: "Título del Board" },
              icon: { type: "string", description: "Ícono opcional del Board" },
              showInSidebar: { type: "boolean", description: "Visibilidad del Board en el sidebar; por defecto false dentro de un Dashboard compuesto" },
              layoutPreset: { type: "string", enum: ["single", "columns", "rows", "grid", "priority", "focus"], description: "Preset de zonas; el número de Blocks debe coincidir con sus zonas, salvo single" },
              blocks: {
                type: "array",
                minItems: 1,
                maxItems: 20,
                items: {
                  type: "object",
                  additionalProperties: false,
                  properties: {
                    title: { type: "string" },
                    format: { type: "string", enum: ["md", "html"] },
                    content: { type: "string", description: "Contenido completo ya redactado" },
                    connectorId: { type: "string", description: "En vez de content: conector con datos en vivo (de list_connector_blocks)" },
                    blockId: { type: "string", description: "Block del conector; acompaña a connectorId" },
                    scope: { type: "string", description: "Opcional, limita los datos a un proyecto o repositorio del conector" },
                    limit: { type: "number", description: "Cantidad de items de un block de conector; por defecto 10" },
                    zone: { type: "number", description: "Zona del layoutPreset, desde 1. Si se usa, todos los Blocks del Board deben indicarla" },
                  },
                  required: ["title"],
                },
              },
            },
            required: ["title", "blocks"],
          },
        },
      },
      required: ["title", "boards"],
    },
  },
];

// Read actions of a connector, offered to the built-in Assistant only while that
// connector is enabled. They are not in TOOL_DEFS because MCP clients already get
// every connector action as its own tool (mcp-server.js, buildGeneratedTool).
const CONNECTOR_TOOL_DEFS = [
  {
    name: "herdr_agents",
    connectorId: "herdr",
    actionId: "sync",
    description: "Lista los agentes de IA abiertos ahora en Herdr en este equipo: cliente, nombre, carpeta, dirección (t2) y estado (idle/done = libre, working = trabajando, blocked = espera a la persona, error).",
    inputSchema: { type: "object", properties: {}, required: [] },
  },
  {
    name: "herdr_guide",
    connectorId: "herdr",
    actionId: "guide",
    description: "Lee el manual del Herdr instalado (comando hc). Con command devuelve las opciones exactas de ese comando (run, ls, read, send, attach, wait, kill...); con topic, una sección del manual; sin nada, el resumen y la lista de secciones. No ejecuta nada en Herdr.",
    inputSchema: {
      type: "object",
      properties: {
        command: { type: "string", description: "Comando de hc, por ejemplo run" },
        topic: { type: "string", description: "Título de una sección devuelta en topics" },
      },
      required: [],
    },
  },
];

const connectorToolEnabled = (def, { kvGet }) => kvGet(`connector-config-${def.connectorId}`)?.value?.enabled === true;

function assistantToolDefs(ctx) {
  return [...TOOL_DEFS, ...CONNECTOR_TOOL_DEFS.filter(def => connectorToolEnabled(def, ctx))];
}

async function runConnectorTool(def, args, ctx) {
  if (!connectorToolEnabled(def, ctx)) throw new Error("connector-not-enabled");
  const { result } = await ctx.executeAction({ connectionId: def.connectorId, actionId: def.actionId, input: args, actor: "assistant" });
  return result;
}

const READ_TOOL_NAMES = new Set(TOOL_DEFS.filter(t => t.kind === "read").map(t => t.name));
const WRITE_TOOL_NAMES = new Set(TOOL_DEFS.filter(t => t.kind === "write").map(t => t.name));

function isReadTool(name) { return READ_TOOL_NAMES.has(name); }
function isWriteTool(name) { return WRITE_TOOL_NAMES.has(name); }
function isKnownTool(name) { return isReadTool(name) || isWriteTool(name); }

function toAnthropicTools(defs = TOOL_DEFS) {
  return defs.map(d => ({ name: d.name, description: d.description, input_schema: d.inputSchema }));
}

function toOpenAITools(defs = TOOL_DEFS) {
  return defs.map(d => ({ type: "function", function: { name: d.name, description: d.description, parameters: d.inputSchema } }));
}

// ── Read handlers — safe to run without confirmation, result goes back to the model ──
function listBoardsSummary({ kvGet }) {
  const pages = kvGet("module-pages")?.value || [];
  return pages
    .filter(p => p.active !== false)
    .map(p => ({ id: p.id, title: p.title, blockCount: ZoneTree.countBlocks(p.tree) }));
}

function listDashboardsSummary({ kvGet }) {
  const dashboards = kvGet("dashboards")?.value || [];
  const pages = kvGet("module-pages")?.value || [];
  const titleById = new Map(pages.map(p => [p.id, p.title]));
  return dashboards
    .filter(d => d.active !== false)
    .map(d => ({ id: d.id, title: d.title, boards: (d.boardIds || []).map(id => titleById.get(id) || id) }));
}

function listConnectorBlockTemplates({ kvGet, kvGetByPrefix }) {
  const configuredKv = kvGetByPrefix ? kvGetByPrefix("connector-config-") : {};
  const configuredIds = new Set(Object.keys(configuredKv).map(key => key.slice("connector-config-".length)));
  return listConnectorBlocks()
    .filter(b => configuredIds.has(b.connectorId))
    .map(b => ({ id: b.id, connectorId: b.connectorId, blockId: b.blockId, title: b.title }));
}

// Qué QR es, sin devolver lo que codifica: un QR de Wi-Fi lleva la contraseña en
// su payload, y este resultado viaja al proveedor del modelo. El tipo basta para
// reutilizar el block; el contenido completo está en la interfaz.
function qrSummary(payload) {
  if (payload?.mode === "dynamic") return { mode: "dynamic" };
  return { mode: "manual", contentType: QRPayload.parse(payload?.value || "").type };
}

function listCustomBlocksSummary({ kvGet }) {
  return (kvGet("custom-blocks")?.value || [])
    .filter(block => block.active !== false)
    .map(block => ({
      id: block.id,
      title: block.title,
      kind: block.kind || "connector",
      ...(block.kind === "content" ? { format: block.format || "md" } : {}),
      ...(block.kind === "qr" ? { qr: qrSummary(block.payload) } : {}),
    }));
}

const READ_HANDLERS = {
  list_boards: listBoardsSummary,
  list_dashboards: listDashboardsSummary,
  list_connector_blocks: listConnectorBlockTemplates,
  list_custom_blocks: listCustomBlocksSummary,
};

// A connector tool answers with a promise; the rest answer at once.
function runReadTool(name, args, ctx) {
  const connectorTool = CONNECTOR_TOOL_DEFS.find(def => def.name === name);
  if (connectorTool) return runConnectorTool(connectorTool, args || {}, ctx);
  const handler = READ_HANDLERS[name];
  if (!handler) throw new Error(`unknown read tool: ${name}`);
  return handler(ctx, args || {});
}

// ── Write handlers — never called automatically, only after a human approves the proposal in the Approval Center ──
function runCreateBoard(ctx, args) {
  const blockIds = Array.isArray(args?.blockIds) ? args.blockIds.filter(Boolean).map(String) : [];
  const tree = ZoneTree.leaf(blockIds);
  return createBoardRecord(ctx, { title: args?.title, icon: args?.icon, tree });
}

function runCreateContentBlock(ctx, args) {
  return createCustomBlockRecord(ctx, {
    kind: "content",
    title: args?.title,
    format: args?.format === "html" ? "html" : "md",
    content: args?.content,
  });
}

// Mismos formatos que el editor (app/qr-payload.js) y la misma validación que la
// ruta REST (createCustomBlockRecord): el modelo solo elige tipo y campos.
const QR_ICON_KEY = /^[a-z][a-z0-9-]{0,31}$/;

function runCreateQrBlock(ctx, args) {
  const contentType = String(args?.contentType || "");
  if (!QRPayload.TYPES.includes(contentType)) throw new Error("qr-content-type-not-supported");
  const given = args?.fields && typeof args.fields === "object" && !Array.isArray(args.fields) ? args.fields : {};
  const fields = QRPayload.emptyFields(contentType);
  for (const key of Object.keys(fields)) {
    if (given[key] === undefined || given[key] === null) continue;
    fields[key] = typeof fields[key] === "boolean" ? given[key] === true || given[key] === "true" : String(given[key]);
  }
  const problem = QRPayload.problem(contentType, fields);
  if (problem) throw new Error(`qr-${contentType}-${problem === "required" ? "fields-required" : problem}`);
  const logoArg = typeof args?.logo === "string" && args.logo.trim() ? args.logo.trim() : "brand";
  if (logoArg !== "brand" && logoArg !== "none" && !QR_ICON_KEY.test(logoArg)) throw new Error("invalid-qr-logo");
  const logo = logoArg === "brand" ? { source: "brand", variant: "light" } : logoArg === "none" ? { source: "none" } : { source: "icon", icon: logoArg };
  return createCustomBlockRecord(ctx, {
    kind: "qr",
    title: args?.title,
    description: args?.description,
    payload: { mode: "manual", value: QRPayload.build(contentType, fields) },
    logo,
    // Con logo, H: el mismo criterio que QRAutoEcLevel en el editor, que al
    // abrir el block lo recalcula igual.
    style: { ecLevel: logo.source === "none" ? "M" : "H", pattern: "square", corners: "square", fgColor: "#000000", bgColor: "#ffffff" },
  });
}

function runAddConnectorBlock(ctx, args) {
  return createCustomBlockRecord(ctx, {
    kind: "connector",
    title: args?.title,
    connectorId: args?.connectorId,
    blockId: args?.blockId,
    limit: args?.limit,
  });
}

function runCreateDashboard(ctx, args) {
  const boardIds = Array.isArray(args?.boardIds) ? args.boardIds.filter(Boolean).map(String) : [];
  return createDashboardRecord(ctx, { title: args?.title, icon: args?.icon, boardIds });
}

function requiredText(value, error) {
  if (typeof value !== "string" || !value.trim()) throw new Error(error);
  return value.trim();
}

function assertUniqueTitles(values, error) {
  const normalized = values.map(value => value.toLocaleLowerCase());
  if (new Set(normalized).size !== normalized.length) throw new Error(error);
}

const PRESET_ZONE_COUNTS = { single: 1, columns: 2, rows: 2, grid: 4, priority: 3, focus: 3 };

function treeWithBlocksInZones(blockIds, preset = "single") {
  const factory = ZoneTree.PRESETS[preset];
  if (!factory) throw new Error("invalid-board-layout-preset");
  if (preset !== "single" && blockIds.length !== PRESET_ZONE_COUNTS[preset]) {
    throw new Error(`layout-${preset}-requires-${PRESET_ZONE_COUNTS[preset]}-blocks`);
  }
  if (preset === "single") return ZoneTree.leaf(blockIds);
  let index = 0;
  const fill = node => node.t === "z"
    ? { ...node, blocks: [blockIds[index++]] }
    : { ...node, a: fill(node.a), b: fill(node.b) };
  return fill(factory());
}

// Explicit placement: several Blocks may share a zone and a zone may stay empty.
function treeWithPlacedBlocks(blockIds, zones, preset) {
  const factory = ZoneTree.PRESETS[preset];
  if (!factory) throw new Error("invalid-board-layout-preset");
  if (zones.some(zone => !Number.isInteger(zone) || zone < 1 || zone > PRESET_ZONE_COUNTS[preset])) throw new Error("invalid-block-zone");
  let number = 0;
  const fill = node => {
    if (node.t !== "z") return { ...node, a: fill(node.a), b: fill(node.b) };
    number += 1;
    return { ...node, blocks: blockIds.filter((_, index) => zones[index] === number) };
  };
  return fill(factory());
}

function boardTree(board, blockIds) {
  const zones = board.blocks.map(block => block.zone);
  if (zones.every(zone => zone === undefined)) return treeWithBlocksInZones(blockIds, board.layoutPreset);
  return treeWithPlacedBlocks(blockIds, zones, board.layoutPreset);
}

// Ids that end up in a URL path when the Block loads its data.
const CONNECTOR_REF = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

function bundleBlock(block, at) {
  const common = {
    title: requiredText(block?.title, `block-title-required-at-${at}`),
    ...(block.zone !== undefined ? { zone: block.zone } : {}),
  };
  if (block.connectorId !== undefined || block.blockId !== undefined) {
    if (block.content !== undefined) throw new Error(`block-has-content-and-connector-at-${at}`);
    if (!CONNECTOR_REF.test(block.connectorId || "") || !CONNECTOR_REF.test(block.blockId || "")) throw new Error(`invalid-connector-block-at-${at}`);
    return { ...common, kind: "connector", connectorId: block.connectorId, blockId: block.blockId, scope: block.scope, limit: block.limit };
  }
  const content = requiredText(block.content, `block-content-required-at-${at}`);
  assertSecureMediaReferences(content);
  return { ...common, kind: "content", format: block.format === "html" ? "html" : "md", content };
}

// Also used by the live draft (core/builder-draft.js) on every step.
function assertBundleTitles({ kvGet }, { title, boardTitles, blockTitles, dashboardId = null }) {
  if (blockTitles.length > 40) throw new Error("dashboard-bundle-block-limit-exceeded");
  assertUniqueTitles(boardTitles, "duplicate-board-title-in-bundle");
  assertUniqueTitles(blockTitles, "duplicate-block-title-in-bundle");
  const taken = (key, name, exceptId) => (kvGet(key)?.value || [])
    .some(item => item.id !== exceptId && String(item.title || "").trim().toLocaleLowerCase() === name.toLocaleLowerCase());
  if (taken("dashboards", title, dashboardId)) throw new Error("dashboard-title-already-exists");
  if (boardTitles.some(name => taken("module-pages", name))) throw new Error("board-title-already-exists");
  if (blockTitles.some(name => taken("custom-blocks", name))) throw new Error("block-title-already-exists");
}

function assertSecureMediaReferences(content) {
  const urls = [];
  const markdownImage = /!\[[^\]]*\]\(([^)\s]+)(?:\s+[^)]*)?\)/g;
  const htmlMedia = /<(?:img|video|audio|source)\b[^>]*\b(?:src|poster)\s*=\s*["']([^"']+)["']/gi;
  let match;
  while ((match = markdownImage.exec(content))) urls.push(match[1]);
  while ((match = htmlMedia.exec(content))) urls.push(match[1]);
  if (urls.some(url => !/^https:\/\//i.test(url))) throw new Error("bundle-media-urls-must-use-https");
}

function runCreateDashboardBundle(ctx, args) {
  const title = requiredText(args?.title, "dashboard-title-required");
  const dashboardId = typeof args?.dashboardId === "string" && args.dashboardId.trim() ? args.dashboardId.trim() : null;
  const boardsInput = args?.boards;
  if (!Array.isArray(boardsInput) || boardsInput.length < 1 || boardsInput.length > 12) {
    throw new Error("boards-must-contain-between-1-and-12-items");
  }

  const boards = boardsInput.map((board, boardIndex) => {
    const boardTitle = requiredText(board?.title, `board-title-required-at-${boardIndex}`);
    if (!Array.isArray(board?.blocks) || board.blocks.length < 1 || board.blocks.length > 20) {
      throw new Error(`board-blocks-must-contain-between-1-and-20-items-at-${boardIndex}`);
    }
    return {
      title: boardTitle,
      icon: board.icon,
      showInSidebar: board.showInSidebar === true,
      layoutPreset: board.layoutPreset || "single",
      blocks: board.blocks.map((block, blockIndex) => bundleBlock(block, `${boardIndex}-${blockIndex}`)),
    };
  });

  for (const board of boards) boardTree(board, board.blocks.map((_, index) => String(index)));

  const existingDashboards = ctx.kvGet("dashboards")?.value || [];
  const existingBoards = ctx.kvGet("module-pages")?.value || [];
  const existingBlocks = ctx.kvGet("custom-blocks")?.value || [];
  const existingDashboard = dashboardId ? existingDashboards.find(item => item.id === dashboardId) : null;
  if (dashboardId && !existingDashboard) throw new Error("dashboard-not-found");
  assertBundleTitles(ctx, {
    title, dashboardId,
    boardTitles: boards.map(board => board.title),
    blockTitles: boards.flatMap(board => board.blocks.map(block => block.title)),
  });

  const createdBlocks = [];
  const createdBoards = [];
  try {
    for (const board of boards) {
      const boardBlocks = board.blocks.map(block => {
        const created = createCustomBlockRecord(ctx, block);
        createdBlocks.push(created);
        return created;
      });
      createdBoards.push(createBoardRecord(ctx, {
        title: board.title,
        icon: board.icon,
        showInSidebar: board.showInSidebar,
        tree: boardTree(board, boardBlocks.map(block => block.id)),
      }));
    }
    const boardIds = createdBoards.map(board => board.id);
    let dashboard;
    if (existingDashboard) {
      dashboard = {
        ...existingDashboard,
        title,
        ...(args?.icon !== undefined ? { icon: String(args.icon) } : {}),
        showInSidebar: args?.showInSidebar !== false,
        active: true,
        boardIds,
        selectedBoardId: boardIds[0] || null,
        updatedAt: new Date().toISOString(),
      };
      ctx.kvSet("dashboards", existingDashboards.map(item => item.id === dashboardId ? dashboard : item));
    } else {
      dashboard = createDashboardRecord(ctx, {
        title,
        icon: args?.icon,
        showInSidebar: args?.showInSidebar !== false,
        boardIds,
      });
    }
    return { title: dashboard.title, dashboard, boards: createdBoards, blocks: createdBlocks };
  } catch (error) {
    ctx.kvSet("custom-blocks", existingBlocks);
    ctx.kvSet("module-pages", existingBoards);
    ctx.kvSet("dashboards", existingDashboards);
    throw error;
  }
}

const WRITE_HANDLERS = {
  create_board: runCreateBoard,
  create_content_block: runCreateContentBlock,
  create_qr_block: runCreateQrBlock,
  add_connector_block: runAddConnectorBlock,
  create_dashboard: runCreateDashboard,
  create_dashboard_bundle: runCreateDashboardBundle,
};

function runWriteTool(name, args, ctx) {
  const handler = WRITE_HANDLERS[name];
  if (!handler) throw new Error(`unknown write tool: ${name}`);
  return handler(ctx, args || {});
}

// Human-readable summary for the confirm/cancel card in the chat UI.
function describeToolCall(name, args = {}) {
  switch (name) {
    case "create_board":
      return `Crear Board "${args.title}"${args.blockIds?.length ? ` con ${args.blockIds.length} block(s)` : ""}`;
    case "create_content_block":
      return `Crear Block de contenido "${args.title}"`;
    case "create_qr_block":
      return `Crear Block QR "${args.title}" (${args.contentType})`;
    case "add_connector_block":
      return `Agregar Block "${args.title}" (${args.connectorId}.${args.blockId})`;
    case "create_dashboard":
      return `Crear Dashboard "${args.title}"${args.boardIds?.length ? ` con ${args.boardIds.length} Board(s)` : ""}`;
    case "create_dashboard_bundle": {
      const boards = Array.isArray(args.boards) ? args.boards : [];
      const blocks = boards.reduce((total, board) => total + (Array.isArray(board.blocks) ? board.blocks.length : 0), 0);
      return `${args.dashboardId ? "Actualizar" : "Crear"} Dashboard completo "${args.title}" con ${boards.length} Board(s) y ${blocks} Block(s)`;
    }
    default:
      return name;
  }
}

module.exports = {
  TOOL_DEFS,
  isReadTool,
  isWriteTool,
  isKnownTool,
  toAnthropicTools,
  toOpenAITools,
  assistantToolDefs,
  runReadTool,
  runWriteTool,
  describeToolCall,
  assertBundleTitles,
  assertSecureMediaReferences,
};
