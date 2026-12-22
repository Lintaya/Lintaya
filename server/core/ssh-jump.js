function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function validPort(value) {
  const port = typeof value === "number" || typeof value === "string" ? Number(value) : NaN;
  return Number.isInteger(port) && port >= 1 && port <= 65535 ? port : null;
}

function parseJump(jump, AppError) {
  if (jump === null) return null;
  if (!isPlainObject(jump) || typeof jump.host !== "string" || !jump.host.trim()) {
    throw AppError.unprocessable("jump must include a non-empty host.");
  }
  let host = jump.host.trim();
  let user = jump.user ?? null;
  let port = jump.port === undefined || jump.port === null || jump.port === "" ? null : validPort(jump.port);
  if (jump.port !== undefined && jump.port !== null && jump.port !== "" && !port) {
    throw AppError.unprocessable("jump.port must be an integer between 1 and 65535.");
  }
  if (user !== null && (typeof user !== "string" || !user.trim())) {
    throw AppError.unprocessable("jump.user must be a non-empty string when provided.");
  }
  const at = host.indexOf("@");
  if (at >= 0) {
    if (!user) user = host.slice(0, at) || null;
    host = host.slice(at + 1);
  }
  const colon = host.lastIndexOf(":");
  if (colon >= 0 && /^\d+$/.test(host.slice(colon + 1))) {
    const pastedPort = validPort(host.slice(colon + 1));
    if (!pastedPort) throw AppError.unprocessable("The jump host port must be between 1 and 65535.");
    if (!port) port = pastedPort;
    host = host.slice(0, colon);
  }
  if (!host.trim()) throw AppError.unprocessable("jump must include a non-empty host.");
  if (jump.vaultItemId !== undefined && jump.vaultItemId !== null && typeof jump.vaultItemId !== "string") {
    throw AppError.unprocessable("jump.vaultItemId must be a string when provided.");
  }
  return { host, port: port || 22, user: user || null, vaultItemId: jump.vaultItemId || null };
}

module.exports = { isPlainObject, validPort, parseJump };
