const path = require("node:path");
const { loadConfig } = require("./core/config");
const { writeApprovalPassword, MIN_PASSWORD_LENGTH, MAX_PASSWORD_LENGTH } = require("./core/services/human-approval");

function readHiddenLine(input, output, prompt) {
  if (!input?.isTTY || typeof input.setRawMode !== "function") {
    const error = new Error("Approval password setup requires an interactive TTY on stdin.");
    error.code = "APPROVAL_PASSWORD_TTY_REQUIRED";
    throw error;
  }
  return new Promise((resolve, reject) => {
    const chars = [];
    let done = false;
    const finish = (error, value) => {
      if (done) return;
      done = true;
      input.removeListener("data", onData);
      try { input.setRawMode(false); } catch {}
      // A resumed stdin would keep the process alive after the last prompt.
      input.pause?.();
      if (error) reject(error); else resolve(value);
    };
    const onData = chunk => {
      // Arrow and function keys arrive as one escape sequence, not as text.
      if (String(chunk).startsWith("\u001b")) return;
      for (const char of String(chunk)) {
        if (char === "\u0003") {
          const error = new Error("Approval password setup interrupted.");
          error.code = "APPROVAL_PASSWORD_INTERRUPTED";
          return finish(error);
        }
        if (char === "\r" || char === "\n") return finish(null, chars.join(""));
        if (char === "\u007f" || char === "\b") { chars.pop(); continue; }
        if (char >= " ") chars.push(char);
      }
    };
    output.write(prompt);
    input.setRawMode(true);
    input.setEncoding("utf8");
    input.on("data", onData);
    input.resume();
  });
}

async function run({ input = process.stdin, output = process.stdout, env = process.env, serverDir = __dirname } = {}) {
  if (!input?.isTTY || typeof input.setRawMode !== "function") {
    const error = new Error("Approval password setup requires an interactive TTY on stdin.");
    error.code = "APPROVAL_PASSWORD_TTY_REQUIRED";
    throw error;
  }
  const config = loadConfig(env, { serverDir: path.resolve(serverDir) });
  output.write("Set the Lintaya human approval password.\n");
  const first = await readHiddenLine(input, output, "Password: ");
  output.write("\n");
  const second = await readHiddenLine(input, output, "Repeat password: ");
  output.write("\n");
  if (first !== second) throw new Error("Passwords do not match.");
  if (first.length < MIN_PASSWORD_LENGTH || first.length > MAX_PASSWORD_LENGTH) {
    throw new Error(`Approval password must be between ${MIN_PASSWORD_LENGTH} and ${MAX_PASSWORD_LENGTH} characters.`);
  }
  writeApprovalPassword(config.approval.file, first);
  output.write(`Approval password saved to ${config.approval.file}. Any open approval session is now closed.\n`);
  return config.approval.file;
}

async function main(options) {
  try {
    return await run(options);
  } catch (error) {
    if (options?.output) options.output.write(`${error.message}\n`);
    else process.stderr.write(`${error.message}\n`);
    if (require.main === module) process.exitCode = 1;
    throw error;
  }
}

if (require.main === module) main().catch(() => {});

module.exports = { main, run, readHiddenLine };
