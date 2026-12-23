const test = require("node:test");
const assert = require("node:assert/strict");
const { AppError } = require("../core/errors");
const { sendAppError } = require("../core/errors");
const { registerDoctorRoutes } = require("./doctor");
// Unit router harness: verifies the injected auth gate precedes every handler.
// No listener or Express installation is needed for these isolated route tests.
function requireAuth(req, res, next) {
  if (req.headers.authorization !== "Bearer test-token") return sendAppError(res, AppError.unauthorized(), req);
  return next();
}
function createApp() {
  const routes = new Map();
  const app = { routes };
  for (const method of ["get", "post"]) app[method] = (url, ...handlers) => {
    assert.equal(handlers[0], requireAuth);
    routes.set(method.toUpperCase() + " " + url, handlers);
  };
  return app;
}
async function request(app, method, url, { headers = {} } = {}) {
  const result = { status: 200, headers: {}, text: "", json() { return JSON.parse(this.text); } };
  const res = {
    set(name, value) { result.headers[name.toLowerCase()] = value; return this; },
    setHeader(name, value) { this.set(name, value); },
    status(code) { result.status = code; return this; },
    json(value) { result.text = JSON.stringify(value); return this; },
  };
  const handlers = app.routes.get(method + " " + url);
  const next = async index => { if (handlers[index]) await handlers[index]({ headers }, res, () => next(index + 1)); };
  await next(0);
  return result;
}

test("Doctor routes require authentication and GET never starts a check", async () => {
  const app = createApp({ token: "test-token" }); let calls = 0;
  const report = { checkedAt: null, running: false, attention: false, summary: { ok: 0, warn: 0, error: 0, off: 0 }, checks: [] };
  registerDoctorRoutes({ app, requireAuth, sendAppError, doctor: { getReport: () => report, run: async () => { calls++; return report; } } });
  for (const [method, url] of [["GET", "/api/doctor"], ["POST", "/api/doctor/run"]]) {
    assert.equal((await request(app, method, url)).status, 401);
  }
  assert.equal(calls, 0);
  const headers = { authorization: "Bearer test-token" };
  const get = await request(app, "GET", "/api/doctor", { headers });
  assert.deepEqual(get.json(), report); assert.equal(calls, 0);
  assert.equal(get.headers["cache-control"], "no-store");
  const post = await request(app, "POST", "/api/doctor/run", { headers });
  assert.deepEqual(post.json(), report); assert.equal(calls, 1);
});

test("unexpected Doctor errors use safe Problem Details", async () => {
  const app = createApp({ token: "test-token" });
  const fail = () => { throw Error("person@example.test token-private C:\\Users\\Private"); };
  registerDoctorRoutes({ app, requireAuth, sendAppError, doctor: { getReport: fail, run: fail } });
  for (const [method, url] of [["GET", "/api/doctor"], ["POST", "/api/doctor/run"]]) {
    const result = await request(app, method, url, { headers: { authorization: "Bearer test-token" } });
    assert.equal(result.status, 500); assert.equal(result.json().code, "DOCTOR_FAILED");
    assert.doesNotMatch(result.text, /person@|token-private|Private/);
  }
});
