// Builder draft — a Dashboard being put together by an agent while the person
// watches it take shape (app/live-build.jsx). One draft at a time, in memory:
// nothing here touches the saved Blocks, Boards or Dashboards. When the person
// presses Create, toBundle() turns the draft into the input of the existing
// create_dashboard_bundle tool, which still needs a human approval to run.
const { randomUUID } = require("node:crypto");
const { AppError } = require("./errors");

const ZONES = { single: 1, columns: 2, rows: 2, grid: 4, priority: 3, focus: 3 };
const LAYOUTS = Object.keys(ZONES);
const MAX_BOARDS = 12;
const MAX_BOARD_BLOCKS = 20;
const MAX_STEPS = 200;

const bad = message => AppError.badRequest(message);

function title(value, what) {
  if (typeof value !== "string" || !value.trim()) throw bad(`${what} needs a title`);
  return value.replace(/\s+/g, " ").trim().slice(0, 160);
}
function icon(value) {
  return typeof value === "string" && value.trim() ? value.trim().slice(0, 32) : null;
}
function layout(value) {
  if (!LAYOUTS.includes(value)) throw bad(`layout must be one of: ${LAYOUTS.join(", ")}`);
  return value;
}
function zone(value, board) {
  const zones = ZONES[board.layout];
  if (!Number.isInteger(value) || value < 1 || value > zones) {
    throw bad(`zone must be between 1 and ${zones} for the "${board.layout}" layout`);
  }
  return value;
}
// The first empty zone; once all are taken, Blocks stack in the last one.
function freeZone(board) {
  for (let n = 1; n <= ZONES[board.layout]; n++) if (!board.blocks.some(block => block.zone === n)) return n;
  return ZONES[board.layout];
}

// checkTitles and checkContent are the bundle's own rules (assistant-tools.js),
// run on every step so the agent hears about a conflict now, not at the end.
// isConnectorBlock(connectorId, blockId) says whether that live Block exists.
function createBuilderDraft({ checkTitles, checkContent, isConnectorBlock, now = () => Date.now() }) {
  let draft = null;
  let seq = 0;

  const current = () => {
    if (!draft) throw AppError.conflict("There is no draft. Start one first.");
    return draft;
  };
  const findBoard = (work, id) => {
    const board = work.boards.find(entry => entry.id === id);
    if (!board) throw AppError.notFound(`Unknown draft board "${id}"`);
    return board;
  };
  const findBlock = (work, id) => {
    for (const board of work.boards) {
      const block = board.blocks.find(entry => entry.id === id);
      if (block) return { board, block };
    }
    throw AppError.notFound(`Unknown draft block "${id}"`);
  };

  // Every change works on a copy, so a rejected step leaves the draft as it was.
  let client = ""; // the MCP client behind the step being run, e.g. "claude-code"
  function change(op, apply) {
    const work = structuredClone(current());
    const { name, boardId = null } = apply(work);
    const titles = {
      title: work.title,
      boardTitles: work.boards.map(board => board.title),
      blockTitles: work.boards.flatMap(board => board.blocks.map(block => block.title)),
    };
    try { checkTitles(titles); } catch (err) { throw bad(err.message); }
    work.seq = ++seq;
    work.updatedAt = now();
    work.approvalId = null;
    if (client) work.client = client;
    work.steps = [...work.steps, { seq, op, title: name, boardId, at: now() }].slice(-MAX_STEPS);
    draft = work;
    return draft;
  }

  function start({ title: name, icon: key, replace }, actor) {
    const hasWork = draft?.boards.length > 0;
    if (hasWork && replace !== true) {
      throw AppError.conflict(`There is already a draft, "${draft.title}". Keep building it, or start with replace: true to drop it.`);
    }
    const previous = draft;
    draft = { id: randomUUID(), seq, actor, client: "", title: "", icon: null, boards: [], steps: [], approvalId: null, nextId: 1, startedAt: now(), updatedAt: now() };
    try {
      return change("start", work => {
        work.title = title(name, "The dashboard");
        work.icon = icon(key);
        return { name: work.title };
      });
    } catch (err) { draft = previous; throw err; }
  }

  function putDashboard(input) {
    return change("dashboard", work => {
      if (input.title !== undefined) work.title = title(input.title, "The dashboard");
      if (input.icon !== undefined) work.icon = icon(input.icon);
      return { name: work.title };
    });
  }

  function putBoard(input) {
    if (input.board !== undefined) {
      return change("board-change", work => {
        const board = findBoard(work, input.board);
        if (input.title !== undefined) board.title = title(input.title, "The board");
        if (input.icon !== undefined) board.icon = icon(input.icon);
        if (input.layout !== undefined && input.layout !== board.layout) {
          board.layout = layout(input.layout);
          const zones = ZONES[board.layout];
          board.blocks.forEach((block, index) => { block.zone = Math.min(index + 1, zones); });
        }
        return { name: board.title, boardId: board.id };
      });
    }
    return change("board-add", work => {
      if (work.boards.length >= MAX_BOARDS) throw bad(`A dashboard holds at most ${MAX_BOARDS} boards`);
      const board = {
        id: `board-${work.nextId++}`, title: title(input.title, "The board"), icon: icon(input.icon),
        layout: input.layout === undefined ? "single" : layout(input.layout), blocks: [],
      };
      work.boards.push(board);
      return { name: board.title, boardId: board.id };
    });
  }

  // Either written content or live data from a connector, never both.
  function source(input) {
    const live = input.connectorId !== undefined || input.blockId !== undefined;
    if (live && input.content !== undefined) throw bad("A block has either content or connectorId + blockId, not both");
    if (live) {
      if (!isConnectorBlock(input.connectorId, input.blockId)) {
        throw bad(`There is no live block "${input.connectorId}.${input.blockId}" on a configured connection`);
      }
      const limit = input.limit === undefined ? 10 : input.limit;
      if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw bad("limit must be between 1 and 100");
      const scope = typeof input.scope === "string" && input.scope.trim() ? input.scope.trim().slice(0, 300) : null;
      return { kind: "connector", connectorId: input.connectorId, blockId: input.blockId, scope, limit };
    }
    if (typeof input.content !== "string" || !input.content.trim()) throw bad("A block needs content, or connectorId + blockId for live data");
    try { checkContent(input.content); } catch (err) { throw bad(err.message); }
    return { kind: "content", format: input.format === "html" ? "html" : "md", content: input.content };
  }

  function putBlock(input) {
    if (input.block === undefined) {
      return change("block-add", work => {
        const board = findBoard(work, input.board);
        if (board.blocks.length >= MAX_BOARD_BLOCKS) throw bad(`A board holds at most ${MAX_BOARD_BLOCKS} blocks`);
        const block = {
          id: `block-${work.nextId++}`, title: title(input.title, "The block"),
          zone: input.zone === undefined ? freeZone(board) : zone(input.zone, board), ...source(input),
        };
        board.blocks.push(block);
        return { name: block.title, boardId: board.id };
      });
    }
    return change("block-change", work => {
      const { board, block } = findBlock(work, input.block);
      if (input.title !== undefined) block.title = title(input.title, "The block");
      const touched = ["content", "format", "connectorId", "blockId", "scope", "limit"].filter(key => input[key] !== undefined);
      if (touched.length) {
        // Fields left out keep their value, unless the block changes kind.
        const becomes = input.content !== undefined ? "content" : input.connectorId !== undefined || input.blockId !== undefined ? "connector" : block.kind;
        const { id, title: name, zone: at, kind, ...kept } = block;
        if (kept.scope === null) delete kept.scope;
        const next = source({ ...(becomes === kind ? kept : {}), ...input });
        Object.keys(block).forEach(key => delete block[key]);
        Object.assign(block, { id, title: name, zone: at }, next);
      }
      let home = board;
      if (input.board !== undefined && input.board !== board.id) {
        home = findBoard(work, input.board);
        if (home.blocks.length >= MAX_BOARD_BLOCKS) throw bad(`A board holds at most ${MAX_BOARD_BLOCKS} blocks`);
        board.blocks = board.blocks.filter(entry => entry !== block);
        block.zone = freeZone(home);
        home.blocks.push(block);
      }
      if (input.zone !== undefined) block.zone = zone(input.zone, home);
      return { name: block.title, boardId: home.id };
    });
  }

  function remove(input) {
    if ((input.board === undefined) === (input.block === undefined)) throw bad("Say which board or which block to remove");
    if (input.board !== undefined) {
      return change("board-remove", work => {
        const board = findBoard(work, input.board);
        work.boards = work.boards.filter(entry => entry !== board);
        return { name: board.title };
      });
    }
    return change("block-remove", work => {
      const { board, block } = findBlock(work, input.block);
      board.blocks = board.blocks.filter(entry => entry !== block);
      return { name: block.title, boardId: board.id };
    });
  }

  const OPS = { start, dashboard: putDashboard, board: putBoard, block: putBlock, remove };

  function run(input, actor) {
    const op = input?.op;
    if (typeof op !== "string" || !Object.hasOwn(OPS, op)) throw bad(`op must be one of: ${Object.keys(OPS).join(", ")}`);
    client = typeof input.client === "string" ? input.client.trim().slice(0, 64) : "";
    return OPS[op](input, actor);
  }

  function toBundle() {
    const work = current();
    if (!work.boards.length) throw bad("The draft has no boards yet");
    const empty = work.boards.find(board => !board.blocks.length);
    if (empty) throw bad(`The board "${empty.title}" has no blocks yet`);
    return {
      title: work.title,
      ...(work.icon ? { icon: work.icon } : {}),
      boards: work.boards.map(board => ({
        title: board.title,
        ...(board.icon ? { icon: board.icon } : {}),
        layoutPreset: board.layout,
        blocks: board.blocks.map(({ id, kind, scope, ...block }) => ({ ...block, ...(scope ? { scope } : {}) })),
      })),
    };
  }

  return {
    run, toBundle,
    get: () => draft,
    discard: () => { draft = null; },
    setApproval: id => { current().approvalId = id; },
  };
}

module.exports = { createBuilderDraft, LAYOUTS };
