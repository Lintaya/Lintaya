// Is a newer Lintaya published?
//
// Lintaya is self-hosted and offline-first, so this is opt-in and off by
// default: it is the only thing in the server that reaches the internet on its
// own, and doing that unasked would break a promise the project makes.
//
// It compares git TAGS, not a branch. Comparing against main would call you
// outdated for your own unreleased commits — the exact situation while a
// release is being cut, when VERSION is already ahead of every published tag.
//
// GitHub allows 60 unauthenticated requests an hour per IP, so the answer is
// cached and a restart loop cannot burn through that budget. No token is ever
// sent: the repository is public and a token here would only put a credential
// on the wire for a version string.

const DEFAULT_REPO = "Lintaya/Lintaya";
const CACHE_KEY = "version-check-cache";
const SETTINGS_KEY = "version-check-settings";
// An hour. GitHub's budget is 60/h; one request an hour leaves it untouched.
const CACHE_TTL_MS = 60 * 60 * 1000;

// A tag name, to its SemVer parts. Returns null for anything that is not a
// release tag so a stray tag ("nightly", "demo-2024") cannot be read as a
// version and announce an upgrade that does not exist.
function parseVersion(tag) {
  const match = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(String(tag || "").trim());
  if (!match) return null;
  return {
    major: Number(match[1]), minor: Number(match[2]), patch: Number(match[3]),
    prerelease: match[4] ? match[4].split(".") : null,
  };
}

// SemVer §11 precedence. The prerelease rules are the ones that matter here,
// because every version Lintaya has ever published is a prerelease: a version
// WITH a prerelease is older than the same version without one (0.1.0-beta.2 <
// 0.1.0), and identifiers are compared one by one, numbers numerically so
// beta.10 is newer than beta.9 rather than sorting as text.
function comparePrerelease(a, b) {
  if (!a && !b) return 0;
  if (!a) return 1;   // 0.1.0 is newer than 0.1.0-beta.2
  if (!b) return -1;
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const x = a[i], y = b[i];
    if (x === undefined) return -1; // beta < beta.1: fewer identifiers is older
    if (y === undefined) return 1;
    if (x === y) continue;
    const xNum = /^\d+$/.test(x), yNum = /^\d+$/.test(y);
    if (xNum && yNum) return Number(x) - Number(y) < 0 ? -1 : 1;
    if (xNum !== yNum) return xNum ? -1 : 1; // numeric identifiers rank lower
    return x < y ? -1 : 1;
  }
  return 0;
}

/** -1 when a is older than b, 0 when equal, 1 when newer. */
function compareVersions(a, b) {
  const left = typeof a === "string" ? parseVersion(a) : a;
  const right = typeof b === "string" ? parseVersion(b) : b;
  if (!left || !right) return 0;
  for (const part of ["major", "minor", "patch"]) {
    if (left[part] !== right[part]) return left[part] < right[part] ? -1 : 1;
  }
  return comparePrerelease(left.prerelease, right.prerelease);
}

/** The newest parseable tag in a GitHub /tags payload, or null. */
function newestTag(tags) {
  let best = null;
  for (const entry of Array.isArray(tags) ? tags : []) {
    const name = typeof entry === "string" ? entry : entry?.name;
    if (!parseVersion(name)) continue; // ignore tags that are not versions
    if (!best || compareVersions(name, best) > 0) best = name;
  }
  return best;
}

/**
 * Builds the checker. `fetchTags` is injected so tests never reach the network,
 * and so the one place that does any I/O stays small enough to read.
 */
function createVersionCheck({ kvGet, kvSet, clock = Date.now, repo = DEFAULT_REPO, fetchTags = githubTags, ttlMs = CACHE_TTL_MS }) {
  function settings() {
    const stored = kvGet(SETTINGS_KEY)?.value;
    // Absent means off. Only an explicit true turns it on, so a half-written or
    // truncated value cannot switch the network on by accident.
    return { enabled: stored?.enabled === true };
  }

  /**
   * Resolves to { state, latest?, current?, detail? }:
   *   off      — the setting is off. Nothing is requested.
   *   current  — up to date, or running ahead of the newest published tag.
   *   outdated — a newer tag exists.
   *   unknown  — could not be checked (offline, GitHub down, rate limited).
   */
  async function check(currentVersion) {
    if (!settings().enabled) return { state: "off" };
    const now = clock();
    const cached = kvGet(CACHE_KEY)?.value;
    // A cached failure is cached too: with no network, retrying every 15
    // minutes with the Doctor would be 96 pointless requests a day.
    if (cached && typeof cached.at === "number" && now - cached.at < ttlMs) {
      return verdict(cached.latest || null, currentVersion, cached.detail);
    }
    let latest = null, detail;
    try {
      latest = newestTag(await fetchTags(repo));
      if (!latest) detail = "no-tags";
    } catch (err) {
      detail = String(err?.message || err).slice(0, 200);
    }
    kvSet(CACHE_KEY, { at: now, latest, detail });
    return verdict(latest, currentVersion, detail);
  }

  function verdict(latest, currentVersion, detail) {
    if (!latest) return { state: "unknown", detail: detail || "no-tags" };
    if (!parseVersion(currentVersion)) return { state: "unknown", detail: "local-version-unreadable" };
    // Newer OR equal is "current": a maintainer running ahead of the last tag
    // is not behind, and must never be told to downgrade.
    return compareVersions(latest, currentVersion) > 0
      ? { state: "outdated", latest, current: currentVersion }
      : { state: "current", latest, current: currentVersion };
  }

  return { check, settings, SETTINGS_KEY, CACHE_KEY };
}

// The only network call. A User-Agent is mandatory: GitHub rejects requests
// without one. Deliberately unauthenticated — the repository is public.
async function githubTags(repo, { timeoutMs = 5000 } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(`https://api.github.com/repos/${repo}/tags?per_page=100`, {
      headers: { Accept: "application/vnd.github+json", "User-Agent": "Lintaya" },
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`github-${response.status}`);
    return await response.json();
  } finally { clearTimeout(timer); }
}

module.exports = {
  createVersionCheck, compareVersions, parseVersion, newestTag, githubTags,
  VERSION_CHECK_SETTINGS_KEY: SETTINGS_KEY, VERSION_CHECK_CACHE_KEY: CACHE_KEY,
};
