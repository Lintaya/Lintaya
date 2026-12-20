const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { createHumanApproval, writeApprovalPassword } = require("./human-approval");

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lintaya-human-approval-"));
const file = path.join(dir, "approval.json");
const password = "correct approval password";
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

test("writes a strict salted hash without writing the password", () => {
  assert.throws(() => writeApprovalPassword(file, "7-chars"));
  assert.doesNotThrow(() => writeApprovalPassword(file, "8 chars!"), "8 characters is the minimum");
  writeApprovalPassword(file, password);
  const raw = fs.readFileSync(file, "utf8");
  assert.equal(raw.includes(password), false);
  const parsed = JSON.parse(raw);
  assert.equal(parsed.version, 1);
  assert.equal(parsed.kdf.name, "scrypt");
  assert.equal(parsed.kdf.N, 32768);
  assert.equal(parsed.kdf.r, 8);
  assert.equal(parsed.kdf.p, 1);
  assert.equal(Buffer.from(parsed.kdf.salt, "base64").length, 16);
  assert.equal(Buffer.from(parsed.hash, "base64").length, 32);
  if (process.platform !== "win32") assert.equal(fs.statSync(file).mode & 0o777, 0o600);
});

test("fails closed for a missing or malformed password file", async () => {
  const missing = createHumanApproval({ file: path.join(dir, "missing") });
  assert.equal(missing.isConfigured(), false);
  await assert.rejects(missing.unlock(password), error => error.code === "APPROVAL_PASSWORD_NOT_CONFIGURED");
  fs.writeFileSync(file, "{}");
  const invalid = createHumanApproval({ file });
  assert.throws(() => invalid.isConfigured(), error => error.code === "APPROVAL_PASSWORD_FILE_INVALID");
  assert.throws(() => invalid.verify("x"), error => error.code === "APPROVAL_PASSWORD_FILE_INVALID");
  writeApprovalPassword(file, password);
});

test("unlocks with a fixed expiry, closes on file changes, and supports explicit lock", async () => {
  let now = 1000;
  const approval = createHumanApproval({ file, now: () => now, ttlMs: 100 });
  await assert.rejects(approval.unlock("incorrect approval password"), error => error.code === "APPROVAL_PASSWORD_INCORRECT");
  const session = await approval.unlock(password);
  assert.equal(typeof session.token, "string");
  assert.equal(session.token.length, 64);
  assert.equal(session.expiresAt, 1100);
  assert.equal(approval.verify(session.token), true);
  now = 1099;
  assert.equal(approval.verify(session.token), true);
  now = 1100;
  assert.equal(approval.verify(session.token), false);
  const fresh = await approval.unlock(password);
  writeApprovalPassword(file, "a different approval password");
  assert.equal(approval.verify(fresh.token), false);
  const next = await approval.unlock("a different approval password");
  assert.equal(approval.lock(next.token), true);
  assert.equal(approval.verify(next.token), false);
  writeApprovalPassword(file, password);
});

test("limits parallel guesses before scrypt and correct unlock clears the window", async () => {
  writeApprovalPassword(file, password);
  const approval = createHumanApproval({ file });
  const results = await Promise.allSettled(Array.from({ length: 20 }, () => approval.unlock("wrong approval password")));
  assert.equal(results.filter(result => result.status === "rejected" && result.reason.code === "APPROVAL_PASSWORD_INCORRECT").length, 5);
  assert.equal(results.filter(result => result.status === "rejected" && result.reason.code === "APPROVAL_PASSWORD_THROTTLED").length, 15);
  await assert.rejects(approval.unlock(password), error => error.code === "APPROVAL_PASSWORD_THROTTLED" && error.details.retryAfterSeconds > 0);

  let now = 0;
  const timed = createHumanApproval({ file, now: () => now });
  const guess = () => assert.rejects(timed.unlock("short"), error => error.code === "APPROVAL_PASSWORD_INCORRECT");
  for (let i = 0; i < 4; i++) await guess();
  await timed.unlock(password); // clears the count
  for (let i = 0; i < 5; i++) await guess();
  await assert.rejects(timed.unlock(password), error => error.code === "APPROVAL_PASSWORD_THROTTLED");
  now = 60 * 1000;
  await timed.unlock(password); // the window has passed
});
