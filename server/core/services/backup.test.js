const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const Database = require("better-sqlite3");
const { MAIN_MIGRATIONS, REPOSITORY_MIGRATIONS, migrate } = require("../database");
const { createBackupService, decryptArchive, encryptSnapshot, MIN_PASSWORD_LENGTH } = require("./backup");

function database(migrations) {
  const db = new Database(":memory:");
  migrate(db, migrations);
  return db;
}

function seed(main, repos, suffix) {
  main.prepare("INSERT INTO kv (key, value, updated_at) VALUES (?, ?, ?)").run(`key-${suffix}`, JSON.stringify({ token: `secret-${suffix}` }), 1);
  main.prepare("INSERT INTO connectors (id, name, created_at) VALUES (?, ?, ?)").run(`connector-${suffix}`, `Connector ${suffix}`, 2);
  main.prepare("INSERT INTO vault_items (id, service, username, secret, updated_at) VALUES (?, ?, ?, ?, ?)").run(`vault-${suffix}`, "Service", "user", `vault-secret-${suffix}`, 3);
  repos.prepare("INSERT INTO repo_settings (project_id, visible, clone_path, pinned, updated_at) VALUES (?, ?, ?, ?, ?)").run(`repo-${suffix}`, 1, `C:/repo-${suffix}`, 1, 4);
}

test("encrypted backup round-trip restores both logical databases and writes a recovery point", async (t) => {
  const main = database(MAIN_MIGRATIONS);
  const repos = database(REPOSITORY_MIGRATIONS);
  const backupDir = fs.mkdtempSync(path.join(os.tmpdir(), "lintaya-backup-"));
  t.after(() => { main.close(); repos.close(); fs.rmSync(backupDir, { recursive: true, force: true }); });
  seed(main, repos, "source");
  const service = createBackupService({ mainDb: main, reposDb: repos, backupDir, now: () => Date.parse("2026-08-21T12:00:00.000Z") });
  const password = "a strong backup password";
  const archive = await service.exportArchive(password);

  const snapshot = await decryptArchive(archive, password);
  assert.equal(snapshot.databases.main.kv[0].key, "key-source");
  assert.equal(snapshot.databases.repos.repo_settings[0].pinned, 1);

  seed(main, repos, "current");
  const restored = await service.restoreArchive(archive, password);
  assert.match(restored.recoveryPoint, /^lintaya-before-import-.*\.lhq$/);
  assert.ok(fs.existsSync(path.join(backupDir, restored.recoveryPoint)));
  assert.deepEqual(main.prepare("SELECT key FROM kv ORDER BY key").all(), [{ key: "key-source" }]);
  assert.deepEqual(repos.prepare("SELECT project_id FROM repo_settings").all(), [{ project_id: "repo-source" }]);
});

test("backup refuses a wrong password without mutating data", async (t) => {
  const main = database(MAIN_MIGRATIONS);
  const repos = database(REPOSITORY_MIGRATIONS);
  const backupDir = fs.mkdtempSync(path.join(os.tmpdir(), "lintaya-backup-"));
  t.after(() => { main.close(); repos.close(); fs.rmSync(backupDir, { recursive: true, force: true }); });
  seed(main, repos, "current");
  const service = createBackupService({ mainDb: main, reposDb: repos, backupDir });
  const archive = await service.exportArchive("a strong backup password");
  await assert.rejects(() => service.restoreArchive(archive, "another valid password"), { code: "BACKUP_DECRYPT_FAILED" });
  assert.deepEqual(main.prepare("SELECT key FROM kv").all(), [{ key: "key-current" }]);
});

test("backup requires a sufficiently long passphrase", async () => {
  const main = database(MAIN_MIGRATIONS);
  const repos = database(REPOSITORY_MIGRATIONS);
  const service = createBackupService({ mainDb: main, reposDb: repos, backupDir: os.tmpdir() });
  await assert.rejects(() => service.exportArchive("short"), { code: "BACKUP_PASSWORD_TOO_SHORT" });
  assert.equal(MIN_PASSWORD_LENGTH, 12);
  main.close(); repos.close();
});

const PASSWORD = "a strong backup password";

function instance(t) {
  const main = database(MAIN_MIGRATIONS);
  const repos = database(REPOSITORY_MIGRATIONS);
  const backupDir = fs.mkdtempSync(path.join(os.tmpdir(), "lintaya-backup-"));
  t.after(() => { main.close(); repos.close(); fs.rmSync(backupDir, { recursive: true, force: true }); });
  return { main, repos, backupDir, service: createBackupService({ mainDb: main, reposDb: repos, backupDir }) };
}

function seedQrLink(main, code, { active = 1, scans = 0, lastScannedAt = null } = {}) {
  main.prepare("INSERT INTO qr_links (code, destination, active, created_at, updated_at, scan_count, last_scanned_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .run(code, `https://${code}.example`, active, "2026-01-01T00:00:00.000Z", "2026-01-02T00:00:00.000Z", scans, lastScannedAt);
}

const qrLinks = (main) => main.prepare("SELECT * FROM qr_links ORDER BY code").all();

test("dynamic QR links survive a restore on a fresh install", async (t) => {
  const source = instance(t);
  seedQrLink(source.main, "printed", { scans: 7, lastScannedAt: "2026-02-01T00:00:00.000Z" });
  seedQrLink(source.main, "retired", { active: 0 });
  const expected = qrLinks(source.main);

  const target = instance(t);
  await target.service.restoreArchive(await source.service.exportArchive(PASSWORD), PASSWORD);
  assert.deepEqual(qrLinks(target.main), expected);
});

test("restoring replaces the QR links created after the backup", async (t) => {
  const { main, service } = instance(t);
  seedQrLink(main, "before");
  const archive = await service.exportArchive(PASSWORD);
  seedQrLink(main, "after");
  await service.restoreArchive(archive, PASSWORD);
  assert.deepEqual(qrLinks(main).map(row => row.code), ["before"]);
});

test("a backup made before QR links were included restores without erasing them", async (t) => {
  const { main, repos, service } = instance(t);
  seed(main, repos, "old");
  const snapshot = service.readSnapshot();
  delete snapshot.databases.main.qr_links;
  const archive = await encryptSnapshot(snapshot, PASSWORD);
  seed(main, repos, "current");
  seedQrLink(main, "printed");
  await service.restoreArchive(archive, PASSWORD);
  assert.deepEqual(main.prepare("SELECT key FROM kv").all(), [{ key: "key-old" }]);
  assert.deepEqual(qrLinks(main).map(row => row.code), ["printed"]);
});

test("a malformed QR links table is rejected without mutating data", async (t) => {
  const { main, service } = instance(t);
  seedQrLink(main, "printed");
  for (const bad of [null, {}, [{ code: "incomplete" }]]) {
    const snapshot = service.readSnapshot();
    snapshot.databases.main.qr_links = bad;
    const archive = await encryptSnapshot(snapshot, PASSWORD);
    await assert.rejects(() => service.restoreArchive(archive, PASSWORD), { code: "INVALID_BACKUP" });
  }
  assert.deepEqual(qrLinks(main).map(row => row.code), ["printed"]);
});
