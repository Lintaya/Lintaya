const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createGuide, COMMANDS } = require("./guide");

const manual = "# hc manual\nintro\n\n## Delegate a task\ntext\n```sh\n## not a heading\n```\n\n## Run programs\nrun \x1b[31mit\x1b[0m\n";
function setup(answer) {
  const calls = [];
  const run = (file, args, options, cb) => {
    calls.push(args);
    assert.equal(options.shell, false);
    assert.equal(options.env.LINTAYA_TOKEN, undefined);
    if (answer) return answer(cb);
    cb(null, args[0] === "--skill" ? manual : "Usage: hc " + args[0], "");
  };
  const guide = createGuide({ run, env: { LINTAYA_HERDR_BIN: "/opt/hc", LINTAYA_TOKEN: "private" }, home: "/home/a", platform: "linux" });
  return { guide, calls };
}

test("the manual is split by its own headings and read from the installed version", async () => {
  const { guide, calls } = setup();
  const index = await guide(true);
  assert.deepEqual(index.topics, ["Overview", "Delegate a task", "Run programs"]);
  assert.match(index.text, /intro/);
  assert.match((await guide(true, { topic: "delegate a TASK" })).text, /## not a heading/);
  assert.equal((await guide(true, { topic: "run" })).text, "run it");
  assert.equal((await guide(true, { topic: "nothing" })).errorCode, "herdr.unknownTopic");
  assert.ok(calls.every(args => args.join(" ") === "--skill"));
});

test("a command only ever asks for its help", async () => {
  const { guide, calls } = setup();
  for (const command of COMMANDS) assert.equal((await guide(true, { command })).title, "hc " + command);
  assert.ok(calls.every(args => args.length === 2 && args[1] === "--help"));
  const before = calls.length;
  for (const command of ["--skill", "t2", "run x", "../x"]) assert.equal((await guide(true, { command })).errorCode, "herdr.unknownTopic");
  assert.equal(calls.length, before);
});

test("a disabled connector or a failing CLI returns a safe code and no text", async () => {
  const off = setup();
  assert.deepEqual([(await off.guide(false)).errorCode, off.calls.length], ["herdr.off", 0]);
  const slow = setup(cb => cb({ killed: true }, "", "private path"));
  const result = await slow.guide(true, { command: "run" });
  assert.equal(result.errorCode, "herdr.timeout");
  assert.doesNotMatch(JSON.stringify(result), /private/);
  const long = setup(cb => cb(null, "x".repeat(50000), ""));
  assert.equal((await long.guide(true, { command: "run" })).text.length, 16000);
});
