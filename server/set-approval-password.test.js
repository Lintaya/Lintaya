const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { EventEmitter } = require("node:events");
const { createHumanApproval } = require("./core/services/human-approval");
const { run } = require("./set-approval-password");

function fakeTty(chunks) {
  const input = new EventEmitter();
  let paused = true;
  Object.assign(input, {
    isTTY: true, raw: false, setEncoding() {}, setRawMode(value) { this.raw = value; },
    pause() { paused = true; },
    resume() {
      paused = false;
      setImmediate(() => { while (!paused && chunks.length) input.emit("data", chunks.shift()); });
    },
    isPaused: () => paused,
  });
  return input;
}

test("CLI saves a password typed twice, never echoes it and releases the terminal", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lintaya-approval-cli-"));
  const file = path.join(dir, "approval.json");
  const attempt = async chunks => {
    const input = fakeTty(chunks);
    let text = "";
    const result = await run({ input, output: { write(value) { text += value; } }, env: { LINTAYA_APPROVAL_FILE: file }, serverDir: dir }).catch(error => error);
    assert.equal(input.raw, false);
    assert.equal(input.isPaused(), true, "stdin must not keep the process alive");
    return { result, text };
  };
  try {
    for (const chunks of [["long enough one\r", "long enough two\r"], ["short\r", "short\r"], ["half typed", "\u0003"]]) {
      assert.ok((await attempt(chunks)).result instanceof Error);
      assert.equal(fs.existsSync(file), false);
    }
    const saved = await attempt(["my long passwordX", "\u007f", "\u001b[A", "\r", "my long password\r"]);
    assert.equal(saved.result, file);
    assert.equal(saved.text.includes("my long password"), false);
    assert.ok((await createHumanApproval({ file }).unlock("my long password")).token);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("CLI refuses non-TTY stdin before writing anything", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lintaya-approval-cli-"));
  const file = path.join(dir, "approval.json");
  const output = { writes: [], write(value) { this.writes.push(value); } };
  await assert.rejects(
    run({ input: { isTTY: false }, output, env: { LINTAYA_APPROVAL_FILE: file }, serverDir: path.dirname(file) }),
    error => error.code === "APPROVAL_PASSWORD_TTY_REQUIRED",
  );
  assert.deepEqual(output.writes, []);
  assert.equal(fs.existsSync(file), false);
  fs.rmSync(dir, { recursive: true, force: true });
});
