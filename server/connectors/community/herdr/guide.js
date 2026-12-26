const { execFile } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const { stripVTControlCharacters } = require("node:util");
const { shellEnv } = require("../../sdk");
const { binary, failure } = require("./client");

// Only `hc <command> --help` and `hc --skill` ever run: neither starts Herdr nor touches a terminal.
const COMMANDS = ["run", "ls", "get", "attach", "read", "send", "keys", "interrupt", "wait", "put", "kill", "rm", "label",
  "keep", "exec", "file", "templates", "events", "server", "update", "machine", "connect", "schema"];
const MAX_TEXT = 16000;
const OVERVIEW = "Overview";

// One entry per "## " heading; a line inside a code block is never a heading.
function sections(manual) {
  const found = [{ title: OVERVIEW, lines: [] }];
  let code = false;
  for (const line of manual.split(/\r?\n/)) {
    if (/^\s*```/.test(line)) code = !code;
    const heading = !code && /^## +(.+)$/.exec(line);
    if (heading) found.push({ title: heading[1].trim(), lines: [] });
    else found.at(-1).lines.push(line);
  }
  return found.map(({ title, lines }) => ({ title, text: lines.join("\n").trim() }));
}

function createGuide({ run = execFile, env = process.env, home = os.homedir(), platform = process.platform,
  exists = fs.existsSync } = {}) {
  const hc = (file, args) => new Promise(resolve => {
    run(file, args, { shell: false, windowsHide: true, timeout: 5000, maxBuffer: 256 * 1024, env: shellEnv(env) },
      (err, stdout, stderr) => resolve(err ? { errorCode: failure(err, stderr) } : { text: stripVTControlCharacters(stdout) }));
  });
  return async function guide(enabled, { topic, command } = {}) {
    const answer = (errorCode, title = "", text = "", topics = []) => ({
      enabled, errorCode, title, text: text.slice(0, MAX_TEXT), topics, commands: COMMANDS,
    });
    if (!enabled) return answer("herdr.off");
    const file = binary(env, home, platform, exists);
    if (!file) return answer("herdr.missing");
    if (command) {
      if (!COMMANDS.includes(command)) return answer("herdr.unknownTopic");
      const help = await hc(file, [command, "--help"]);
      return help.errorCode ? answer(help.errorCode) : answer(null, "hc " + command, help.text.trim());
    }
    const manual = await hc(file, ["--skill"]);
    if (manual.errorCode) return answer(manual.errorCode);
    const all = sections(manual.text), topics = all.map(s => s.title);
    const wanted = (topic || OVERVIEW).trim().toLowerCase();
    const section = all.find(s => s.title.toLowerCase() === wanted) || all.find(s => s.title.toLowerCase().includes(wanted));
    return section ? answer(null, section.title, section.text, topics) : answer("herdr.unknownTopic", "", "", topics);
  };
}

module.exports = { createGuide, readGuide: createGuide(), COMMANDS };
