const assert = require("node:assert/strict");
const http = require("node:http");
const { spawn } = require("node:child_process");
const test = require("node:test");

const { gitAuthArgs } = require("./git-auth");

const HEADER = "Bearer test-token";

test("gitAuthArgs scopes HTTPS credentials to the clone URL origin", () => {
  assert.deepEqual(gitAuthArgs("https://github.com/acme/project.git", HEADER), [
    "-c", "http.https://github.com/.extraheader=Authorization: Bearer test-token",
  ]);
});

test("gitAuthArgs keeps an HTTP port in the scoped key", () => {
  assert.deepEqual(gitAuthArgs("http://127.0.0.1:8123/acme/project.git", HEADER), [
    "-c", "http.http://127.0.0.1:8123/.extraheader=Authorization: Bearer test-token",
  ]);
});

test("gitAuthArgs excludes URL userinfo from the scoped key", () => {
  assert.deepEqual(gitAuthArgs("https://user:password@example.test/project.git", HEADER), [
    "-c", "http.https://example.test/.extraheader=Authorization: Bearer test-token",
  ]);
});

test("gitAuthArgs does not create auth arguments for non-HTTP clone URLs", () => {
  for (const cloneUrl of [undefined, "", "not a URL", "ssh://git@example.test/project.git", "git@example.test:project.git", "file:///tmp/project.git"]) {
    assert.deepEqual(gitAuthArgs(cloneUrl, HEADER), [], cloneUrl);
  }
});

function listen(server) {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.removeListener("error", reject);
      resolve(server.address().port);
    });
  });
}

function close(server) {
  return new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
}

function runGit(args) {
  return new Promise((resolve, reject) => {
    const child = spawn("git", args, {
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => { stdout += chunk; });
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    child.once("error", reject);
    child.once("close", (code, signal) => resolve({ code, signal, stdout, stderr }));
  });
}

test("gitAuthArgs scopes a real git request to server A, not server B", async (t) => {
  const seenA = [];
  const seenB = [];
  const serverA = http.createServer((req, res) => {
    seenA.push(req.headers);
    res.writeHead(404);
    res.end();
  });
  const serverB = http.createServer((req, res) => {
    seenB.push(req.headers);
    res.writeHead(404);
    res.end();
  });
  const portA = await listen(serverA);
  const portB = await listen(serverB);
  t.after(async () => {
    await close(serverA);
    await close(serverB);
  });

  const urlA = `http://127.0.0.1:${portA}/project.git`;
  const urlB = `http://127.0.0.1:${portB}/project.git`;
  const argsForA = gitAuthArgs(urlA, HEADER);
  const resultA = await runGit([...argsForA, "ls-remote", urlA]);
  const resultB = await runGit([...argsForA, "ls-remote", urlB]);

  assert.notEqual(resultA.code, 0);
  assert.notEqual(resultB.code, 0);
  assert.equal(seenA[0]?.authorization, HEADER);
  assert.equal(seenB[0]?.authorization, undefined);
});
