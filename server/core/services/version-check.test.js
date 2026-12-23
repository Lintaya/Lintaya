const assert = require("node:assert/strict");
const test = require("node:test");
const { createVersionCheck, compareVersions, parseVersion, newestTag } = require("./version-check");

// A checker wired to an in-memory kv and a fake GitHub, so no test touches the
// network. `calls` counts requests, which is how the cache is proven.
function setup({ enabled = true, tags = [], fail = null, now = 1_000_000 } = {}) {
  const kv = new Map();
  if (enabled) kv.set("version-check-settings", { enabled: true });
  const calls = [];
  const check = createVersionCheck({
    kvGet: key => (kv.has(key) ? { value: kv.get(key) } : null),
    kvSet: (key, value) => kv.set(key, value),
    clock: () => now,
    fetchTags: async (repo) => {
      calls.push(repo);
      if (fail) throw new Error(fail);
      return tags.map(name => ({ name }));
    },
  });
  return { check, calls, kv, setNow: value => { now = value; } };
}

// ── La comparación ───────────────────────────────────────────────────────────

test("version parsing rejects anything that is not a release tag", () => {
  assert.equal(parseVersion("v0.1.0-beta.2").major, 0);
  assert.equal(parseVersion("0.1.0").patch, 0);
  for (const bad of ["nightly", "demo-2024", "v1.2", "", null, "latest", "v1.2.3.4"]) {
    assert.equal(parseVersion(bad), null, `should not parse ${bad}`);
  }
});

test("a prerelease is older than the release it leads to", () => {
  // Todas las versiones publicadas de Lintaya son prereleases, así que esta es
  // la regla que más se usa.
  assert.equal(compareVersions("v0.1.0-beta.1", "v0.1.0-beta.2"), -1);
  assert.equal(compareVersions("v0.1.0-beta.2", "v0.1.0"), -1);
  assert.equal(compareVersions("v0.1.0", "v0.1.0-beta.2"), 1);
  assert.equal(compareVersions("v0.1.0-beta.2", "v0.1.0-beta.2"), 0);
});

test("numeric prerelease identifiers compare as numbers, not as text", () => {
  // Como texto "beta.10" < "beta.9", que es justo lo que no debe pasar.
  assert.equal(compareVersions("v0.1.0-beta.9", "v0.1.0-beta.10"), -1);
  assert.equal(compareVersions("v0.1.0-beta.10", "v0.1.0-beta.9"), 1);
});

test("numeric ordering holds across major, minor and patch", () => {
  assert.equal(compareVersions("v0.9.0", "v0.10.0"), -1);
  assert.equal(compareVersions("v1.0.0", "v0.99.99"), 1);
  assert.equal(compareVersions("v0.1.2", "v0.1.10"), -1);
});

test("the newest tag wins regardless of the order GitHub returns them", () => {
  assert.equal(newestTag([{ name: "v0.1.0-beta.1" }, { name: "v0.1.0" }, { name: "v0.1.0-beta.2" }]), "v0.1.0");
  assert.equal(newestTag([{ name: "v0.1.0-beta.2" }, { name: "v0.1.0-beta.1" }]), "v0.1.0-beta.2");
  assert.equal(newestTag([]), null);
});

test("tags that are not versions are ignored", () => {
  // Un tag suelto no debe poder anunciar una actualización inexistente.
  assert.equal(newestTag([{ name: "nightly" }, { name: "v0.1.0-beta.2" }, { name: "demo" }]), "v0.1.0-beta.2");
  assert.equal(newestTag([{ name: "nightly" }, { name: "latest" }]), null);
});

// ── El estado que ve el Doctor ───────────────────────────────────────────────

test("the check is off by default and makes no request at all", async () => {
  const { check, calls } = setup({ enabled: false, tags: ["v9.9.9"] });
  assert.deepEqual(await check.check("0.1.0-beta.2"), { state: "off" });
  // Lo que de verdad importa: apagada no toca la red, ni siquiera para cachear.
  assert.equal(calls.length, 0);
});

test("a newer published tag reports outdated with both versions", async () => {
  const { check } = setup({ tags: ["v0.1.0-beta.1", "v0.2.0"] });
  const result = await check.check("0.1.0-beta.2");
  assert.equal(result.state, "outdated");
  assert.equal(result.latest, "v0.2.0");
  assert.equal(result.current, "0.1.0-beta.2");
});

test("the same version reports current", async () => {
  const { check } = setup({ tags: ["v0.1.0-beta.2"] });
  assert.equal((await check.check("0.1.0-beta.2")).state, "current");
});

test("running ahead of the newest tag is current, never a downgrade prompt", async () => {
  // El caso real de hoy: durante un corte de versión, VERSION va por delante
  // del último tag publicado. Decirle al mantenedor que se actualice sería
  // decirle que retroceda.
  const { check } = setup({ tags: ["v0.1.0-beta.1"] });
  const result = await check.check("0.1.0-beta.2");
  assert.equal(result.state, "current");
});

test("a network failure is unknown, not an error, and does not throw", async () => {
  const { check } = setup({ fail: "fetch failed" });
  const result = await check.check("0.1.0-beta.2");
  assert.equal(result.state, "unknown");
  assert.equal(result.detail, "fetch failed");
});

test("a repository with no version tags is unknown, not outdated", async () => {
  const { check } = setup({ tags: ["nightly"] });
  const result = await check.check("0.1.0-beta.2");
  assert.equal(result.state, "unknown");
  assert.equal(result.detail, "no-tags");
});

test("an unreadable local version is unknown, not outdated", async () => {
  const { check } = setup({ tags: ["v0.2.0"] });
  const result = await check.check("not-a-version");
  assert.equal(result.state, "unknown");
  assert.equal(result.detail, "local-version-unreadable");
});

// ── La caché, que protege el presupuesto de GitHub ───────────────────────────

test("a second check inside the window reuses the cache instead of requesting", async () => {
  const { check, calls } = setup({ tags: ["v0.2.0"] });
  await check.check("0.1.0-beta.2");
  await check.check("0.1.0-beta.2");
  await check.check("0.1.0-beta.2");
  assert.equal(calls.length, 1);
});

test("a failure is cached too, so being offline cannot hammer the API", async () => {
  // El Doctor corre cada 15 minutos. Sin esto, un equipo sin internet haría 96
  // peticiones inútiles al día.
  const { check, calls } = setup({ fail: "fetch failed" });
  await check.check("0.1.0-beta.2");
  const second = await check.check("0.1.0-beta.2");
  assert.equal(calls.length, 1);
  assert.equal(second.state, "unknown");
});

test("the cache expires so a real update is eventually noticed", async () => {
  const { check, calls, setNow } = setup({ tags: ["v0.2.0"], now: 1_000_000 });
  await check.check("0.1.0-beta.2");
  setNow(1_000_000 + 61 * 60 * 1000);
  await check.check("0.1.0-beta.2");
  assert.equal(calls.length, 2);
});

test("only an explicit true enables the check", async () => {
  // Un valor a medio escribir no debe encender la red.
  for (const stored of [{}, { enabled: "yes" }, { enabled: 1 }, null]) {
    const kv = new Map([["version-check-settings", stored]]);
    const calls = [];
    const check = createVersionCheck({
      kvGet: key => (kv.has(key) ? { value: kv.get(key) } : null),
      kvSet: () => {},
      fetchTags: async () => { calls.push(1); return []; },
    });
    assert.deepEqual(await check.check("0.1.0-beta.2"), { state: "off" }, `stored=${JSON.stringify(stored)}`);
    assert.equal(calls.length, 0);
  }
});
