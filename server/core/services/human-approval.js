const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { AppError } = require("../errors");

const VERSION = 1;
const KDF = { name: "scrypt", N: 32768, r: 8, p: 1 };
const SALT_BYTES = 16;
const HASH_BYTES = 32;
const MAXMEM = 64 * 1024 * 1024;
const MIN_PASSWORD_LENGTH = 12;
const MAX_PASSWORD_LENGTH = 1024;
const ATTEMPT_WINDOW_MS = 60 * 1000;
const MAX_ATTEMPTS = 5;

function approvalError(code, status, message, details = null) {
  return new AppError(message, { code, status, details });
}

function validatePassword(password) {
  if (typeof password !== "string" || password.length < MIN_PASSWORD_LENGTH || password.length > MAX_PASSWORD_LENGTH) {
    throw new TypeError(`Approval password must be between ${MIN_PASSWORD_LENGTH} and ${MAX_PASSWORD_LENGTH} characters`);
  }
}

function readApprovalFile(file) {
  let content;
  try {
    content = fs.readFileSync(file);
  } catch (error) {
    if (error?.code === "ENOENT") return null;
    throw approvalError("APPROVAL_PASSWORD_FILE_INVALID", 503, "Approval password file is unreadable.");
  }

  let record;
  try {
    record = JSON.parse(content.toString("utf8"));
  } catch {
    throw approvalError("APPROVAL_PASSWORD_FILE_INVALID", 503, "Approval password file is malformed.");
  }
  const exact = (value, keys) => value && typeof value === "object" && !Array.isArray(value)
    && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
  if (!exact(record, ["version", "kdf", "hash"]) || record.version !== VERSION
    || !exact(record.kdf, ["name", "N", "r", "p", "salt"])
    || record.kdf.name !== KDF.name || record.kdf.N !== KDF.N || record.kdf.r !== KDF.r || record.kdf.p !== KDF.p
    || typeof record.kdf.salt !== "string" || typeof record.hash !== "string") {
    throw approvalError("APPROVAL_PASSWORD_FILE_INVALID", 503, "Approval password file has an invalid format.");
  }

  let salt;
  let hash;
  try {
    salt = Buffer.from(record.kdf.salt, "base64");
    hash = Buffer.from(record.hash, "base64");
  } catch {
    throw approvalError("APPROVAL_PASSWORD_FILE_INVALID", 503, "Approval password file has invalid encoded data.");
  }
  if (salt.length !== SALT_BYTES || hash.length !== HASH_BYTES
    || salt.toString("base64") !== record.kdf.salt || hash.toString("base64") !== record.hash) {
    throw approvalError("APPROVAL_PASSWORD_FILE_INVALID", 503, "Approval password file has invalid encoded data.");
  }
  return { content, salt, hash, digest: crypto.createHash("sha256").update(content).digest("hex") };
}

function writeApprovalPassword(file, password) {
  validatePassword(password);
  const dir = path.dirname(file);
  const temp = path.join(dir, `${path.basename(file)}.${crypto.randomBytes(8).toString("hex")}.tmp`);
  const salt = crypto.randomBytes(SALT_BYTES);
  const hash = crypto.scryptSync(password, salt, HASH_BYTES, { N: KDF.N, r: KDF.r, p: KDF.p, maxmem: MAXMEM });
  const record = JSON.stringify({ version: VERSION, kdf: { ...KDF, salt: salt.toString("base64") }, hash: hash.toString("base64") }) + "\n";
  try {
    const fd = fs.openSync(temp, "wx", 0o600);
    try {
      fs.writeFileSync(fd, record, "utf8");
      fs.fchmodSync(fd, 0o600);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(temp, file);
  } catch (error) {
    try { fs.unlinkSync(temp); } catch {}
    throw error;
  }
}

function createHumanApproval({ file, now = Date.now, ttlMs = 15 * 60 * 1000 } = {}) {
  if (!file) throw new TypeError("createHumanApproval requires file");
  const sessions = new Map();
  let attempts = [];

  function configuredFile() {
    return readApprovalFile(file);
  }

  function isConfigured() {
    return Boolean(configuredFile());
  }

  function prune() {
    const current = now();
    for (const [digest, session] of sessions) if (session.expiresAt <= current) sessions.delete(digest);
  }

  function countAttempt() {
    const cutoff = now() - ATTEMPT_WINDOW_MS;
    attempts = attempts.filter(timestamp => timestamp > cutoff);
    if (attempts.length >= MAX_ATTEMPTS) {
      const retryAfterSeconds = Math.max(1, Math.ceil((attempts[0] + ATTEMPT_WINDOW_MS - now()) / 1000));
      throw approvalError("APPROVAL_PASSWORD_THROTTLED", 429, "Too many approval password attempts.", { retryAfterSeconds });
    }
    attempts.push(now());
  }

  async function unlock(password) {
    const record = configuredFile();
    if (!record) throw approvalError("APPROVAL_PASSWORD_NOT_CONFIGURED", 503, "Approval password is not configured.");
    countAttempt();
    if (typeof password !== "string" || password.length < MIN_PASSWORD_LENGTH || password.length > MAX_PASSWORD_LENGTH) {
      throw approvalError("APPROVAL_PASSWORD_INCORRECT", 403, "Incorrect approval password.");
    }
    const candidate = await new Promise((resolve, reject) => {
      crypto.scrypt(password, record.salt, HASH_BYTES, { N: KDF.N, r: KDF.r, p: KDF.p, maxmem: MAXMEM }, (error, hash) => error ? reject(error) : resolve(hash));
    });
    if (candidate.length !== record.hash.length || !crypto.timingSafeEqual(candidate, record.hash)) {
      throw approvalError("APPROVAL_PASSWORD_INCORRECT", 403, "Incorrect approval password.");
    }
    attempts = [];
    prune();
    while (sessions.size >= 50) sessions.delete(sessions.keys().next().value);
    const token = crypto.randomBytes(32).toString("hex");
    const expiresAt = now() + ttlMs;
    sessions.set(crypto.createHash("sha256").update(token).digest("hex"), { expiresAt, fileDigest: record.digest });
    return { token, expiresAt };
  }

  function verify(token) {
    const record = configuredFile();
    if (!record || typeof token !== "string") return false;
    prune();
    const digest = crypto.createHash("sha256").update(token).digest("hex");
    const session = sessions.get(digest);
    if (!session || session.expiresAt <= now() || session.fileDigest !== record.digest) {
      if (session) sessions.delete(digest);
      return false;
    }
    return true;
  }

  function lock(token) {
    if (typeof token !== "string") return false;
    const digest = crypto.createHash("sha256").update(token).digest("hex");
    return sessions.delete(digest);
  }

  function requireHuman({ sendAppError } = {}) {
    return (req, res, next) => {
      try {
        if (req.get("X-Actor")) throw AppError.forbidden("approval-requires-human");
        if (!isConfigured()) throw approvalError("APPROVAL_PASSWORD_NOT_CONFIGURED", 503, "Approval password is not configured.");
        if (!verify(req.get("X-Lintaya-Approval"))) throw approvalError("APPROVAL_SESSION_REQUIRED", 403, "A valid human approval session is required.");
        next();
      } catch (error) {
        if (sendAppError) return sendAppError(res, error, req);
        next(error);
      }
    };
  }

  return { isConfigured, unlock, verify, lock, requireHuman };
}

module.exports = { createHumanApproval, writeApprovalPassword, MIN_PASSWORD_LENGTH, MAX_PASSWORD_LENGTH, KDF };
