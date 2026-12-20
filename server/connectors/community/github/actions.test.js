const assert = require("node:assert/strict");
const { test } = require("node:test");

const { createActionRegistry } = require("../../../core/actions/registry");
const { createActionExecutor } = require("../../../core/actions/execute");
const { registerGithubActions } = require("./actions");

function makeKv(seed = {}) {
  const rows = new Map(Object.entries(seed));
  return {
    kvGet: (key) => (rows.has(key) ? { value: rows.get(key) } : null),
    kvSet: (key, value) => rows.set(key, value),
  };
}

function setup({ seed = {}, request, sync, approvalStore } = {}) {
  const registry = createActionRegistry();
  registerGithubActions({ registry, request, sync, now: () => 0, isoNow: () => "2026-08-25T00:00:00.000Z" });
  const { kvGet, kvSet } = makeKv(seed);
  const logs = [];
  const connectorLog = (id, level, msg, meta) => logs.push({ id, level, msg, meta });
  const resolveConnectorType = (id) => (id.startsWith("github") ? "github" : id);
  const executeAction = createActionExecutor({ registry, kvGet, kvSet, connectorLog, resolveConnectorType, approvalStore });
  return { executeAction, kvGet, kvSet, logs, registry };
}

test("github.status calls the real client function and returns a normalized shape", async () => {
  let calledWith = null;
  const { executeAction } = setup({
    seed: { "connector-config-github": { baseUrl: "https://api.github.com", token: "t" } },
    request: async (baseUrl, token, path) => { calledWith = { baseUrl, token, path }; return { login: "lintaya-bot" }; },
  });
  const result = await executeAction({ connectionId: "github", actionId: "status", input: {} });
  assert.equal(result.ok, true);
  assert.equal(result.actionId, "github.status");
  assert.deepEqual(result.result, { status: "ok", latency: "0ms", user: "lintaya-bot" });
  assert.deepEqual(calledWith, { baseUrl: "https://api.github.com", token: "t", path: "/user" });
});

test("github.sync writes connector-data/connector-status the same way the legacy route does", async () => {
  const { executeAction, kvGet } = setup({
    seed: { "connector-config-github": { baseUrl: "https://api.github.com", token: "t" } },
    sync: async () => ({
      projects: [{ id: 1 }, { id: 2 }, { id: 3 }],
      deployments: [{ id: 10 }],
      commits: [{ id: "abc" }, { id: "def" }],
    }),
  });
  const result = await executeAction({ connectionId: "github", actionId: "sync", input: {} });
  assert.equal(result.ok, true);
  assert.deepEqual(result.result, {
    projectCount: 3,
    deploymentCount: 1,
    commitCount: 2,
    syncedAt: "2026-08-25T00:00:00.000Z",
  });
  const data = kvGet("connector-data-github").value;
  assert.equal(data.projects.length, 3);
  const status = kvGet("connector-status-github").value;
  assert.equal(status.status, "ok");
  assert.equal(status.itemsSynced, 6);
});

test("github.sync works identically against a second instance, isolated from the base connection", async () => {
  const { executeAction, kvGet } = setup({
    seed: {
      "connector-config-github": { baseUrl: "https://api.github.com", token: "base-token" },
      "connector-config-github2": { baseUrl: "https://api.github.com", token: "extra-token" },
    },
    sync: async (cfg) => ({
      projects: cfg.token === "extra-token" ? [{ id: 99 }] : [],
      deployments: [],
      commits: [],
    }),
  });
  const result = await executeAction({ connectionId: "github2", actionId: "sync", input: {} });
  assert.equal(result.connectorTypeId, "github");
  assert.equal(result.connectionId, "github2");
  assert.equal(result.result.projectCount, 1);
  assert.equal(kvGet("connector-data-github"), null, "the base connection's data must stay untouched");
});

test("github.status rejects unexpected input per its inputSchema", async () => {
  const { AppError } = require("../../../core/errors");
  const { executeAction } = setup({
    seed: { "connector-config-github": { token: "t" } },
    request: async () => ({ login: "x" }),
  });
  await assert.rejects(
    executeAction({ connectionId: "github", actionId: "status", input: { unexpected: true } }),
    (err) => err instanceof AppError && err.status === 400 && err.message === "invalid-input",
  );
});

test("registerGithubActions registers exactly its ten actions, all under connectorTypeId github", () => {
  const registry = createActionRegistry();
  registerGithubActions({ registry, request: async () => ({}), sync: async () => ({ projects: [], deployments: [], commits: [] }) });
  const actions = registry.listActionsForType("github");
  assert.deepEqual(actions.map((a) => a.id).sort(), ["approve-pull-request", "create-pull-request", "create-repository", "enable-dependabot", "merge-pull-request", "run-workflow", "set-actions-variables", "status", "sync", "update-pull-request"]);
  assert.equal(registry.getAction("github", "status").effect, "read");
  assert.equal(registry.getAction("github", "sync").effect, "write");
  assert.equal(registry.getAction("github", "create-repository").effect, "write");
  // Aprobar escribe en el proveedor, pero no destruye nada y se puede retirar
  // desde GitHub: "write", no "destructive", que exigiria Approval Center.
  assert.equal(registry.getAction("github", "approve-pull-request").effect, "write");
  assert.equal(registry.getAction("github", "update-pull-request").effect, "write");
  assert.equal(registry.getAction("github", "create-pull-request").effect, "write");
  assert.equal(registry.getAction("github", "set-actions-variables").effect, "write");
  assert.equal(registry.getAction("github", "run-workflow").effect, "write");
  // Fusionar reescribe la rama destino y no se deshace con un clic: es la unica
  // destructiva del conector, y eso es lo que la manda al Approval Center.
  assert.equal(registry.getAction("github", "merge-pull-request").effect, "destructive");
});

test("github actions reject every unsafe project value before GitHub or Approval Center", async () => {
  const invalidProjects = [
    "owner/repo/merges?",
    "owner/repo\\pulls\\5\\merge?",
    "owner/repo?x=1",
    "owner/repo#x",
    "owner/repo%2Fmerges",
    "../user",
    "owner/..",
    "./repo",
    "owner/.",
    "owner",
    "owner/repo/extra",
    " owner/repo",
    "owner/repo\n",
  ];
  const actionInputs = {
    "approve-pull-request": { number: 10 },
    "update-pull-request": { number: 10, title: "updated" },
    "create-pull-request": { title: "new", head: "fix", base: "main" },
    "merge-pull-request": { number: 10 },
    "set-actions-variables": { variables: { SITE_BUCKET: "site" } },
    "run-workflow": { workflow: "deploy.yml", ref: "main" },
    "enable-dependabot": {},
  };

  for (const [actionId, rest] of Object.entries(actionInputs)) {
    for (const project of invalidProjects) {
      let requested = 0;
      let approvals = 0;
      const { executeAction, logs } = setup({
        seed: { "connector-config-github": { baseUrl: "https://api.github.com", token: "t" } },
        request: async () => { requested += 1; return null; },
        approvalStore: {
          request: () => { approvals += 1; return { id: "approval-1" }; },
        },
      });

      await assert.rejects(
        () => executeAction({ connectionId: "github", actionId, input: { project, ...rest } }),
        (error) => error.status === 400 && error.message === "invalid-input",
        actionId + " must reject " + JSON.stringify(project) + " with HTTP 400",
      );
      assert.equal(requested, 0, actionId + " must not call GitHub for " + JSON.stringify(project));
      assert.equal(approvals, 0, actionId + " must not create an approval for " + JSON.stringify(project));
      assert.equal(logs.length, 0, actionId + " must not log a rejected input");
    }
  }
});

test("github actions continue to accept legitimate repository names", async () => {
  const projects = ["octo/lintaya", "my-org/repo.name", "user_name/.github", "o/..repo"];
  const actionInputs = {
    "approve-pull-request": { number: 10 },
    "update-pull-request": { number: 10, title: "updated" },
    "create-pull-request": { title: "new", head: "fix", base: "main" },
    "merge-pull-request": { number: 10 },
    "set-actions-variables": { variables: { SITE_BUCKET: "site" } },
    "run-workflow": { workflow: "deploy.yml", ref: "main" },
    "enable-dependabot": {},
  };

  for (const project of projects) {
    for (const [actionId, rest] of Object.entries(actionInputs)) {
      const calls = [];
      const approvalStore = {
        consume: () => {},
        finish: () => {},
      };
      const { executeAction } = setup({
        seed: { "connector-config-github": { baseUrl: "https://api.github.com", token: "t" } },
        request: async (baseUrl, token, path, method) => {
          calls.push({ path, method });
          if (actionId === "approve-pull-request") {
            return { id: 99, state: "APPROVED", user: { login: "reviewer" } };
          }
          if (actionId === "update-pull-request") return { number: 10, title: "updated" };
          if (actionId === "create-pull-request") {
            return { number: 11, title: "new", state: "open", draft: false, head: { ref: "fix" }, base: { ref: "main" } };
          }
          if (actionId === "merge-pull-request") return { merged: true };
          if (actionId === "run-workflow") return { workflow_run_id: 1, html_url: "https://github.com/example/run/1" };
          return null;
        },
        approvalStore,
      });

      const result = await executeAction({
        connectionId: "github",
        actionId,
        input: { project, ...rest },
        ...(actionId === "merge-pull-request" ? { approvalId: "approval-1" } : {}),
      });
      assert.equal(result.ok, true, actionId + " must accept " + project);
      assert.ok(calls.length > 0, actionId + " must reach the handler for " + project);
      assert.ok(calls.every((call) => call.path.startsWith("/repos/" + project + "/")));
    }
  }
});

test("github.merge-pull-request is destructive: the first call stays pending and never reaches GitHub", async () => {
  let llamado = false;
  const { executeAction, logs } = setup({
    seed: { "connector-config-github": { baseUrl: "https://api.github.com", token: "t" } },
    request: async () => { llamado = true; return { merged: true }; },
  });

  const resultado = await executeAction({
    connectionId: "github", actionId: "merge-pull-request",
    input: { project: "octo/lintaya", number: 11 },
  });

  assert.equal(llamado, false, "sin aprobacion no se toca el proveedor");
  assert.equal(resultado.ok, false);
  assert.equal(resultado.pending, true);
  assert.equal(resultado.error, "pending-approval");
  assert.equal(logs[0].meta.effect, "destructive");
});

test("github.merge-pull-request refuses an abbreviated sha before spending an approval", async () => {
  let llamado = false;
  const { executeAction } = setup({
    seed: { "connector-config-github": { baseUrl: "https://api.github.com", token: "t" } },
    request: async () => { llamado = true; return {}; },
  });

  // GitHub contesta 422 a un sha abreviado, pero solo despues de aprobar: para
  // entonces la aprobacion ya se gasto en una peticion que no podia funcionar.
  await assert.rejects(
    () => executeAction({ connectionId: "github", actionId: "merge-pull-request",
      input: { project: "octo/lintaya", number: 11, sha: "f5508ce8" } }),
    (error) => error.code === "BAD_REQUEST",
  );
  assert.equal(llamado, false);

  // El completo de 40 sí pasa la validación y queda pendiente de aprobación.
  const pendiente = await executeAction({
    connectionId: "github", actionId: "merge-pull-request",
    input: { project: "octo/lintaya", number: 11, sha: "f5508ce89d56bb1e4ceec2f09850a85dc8539b61" },
  });
  assert.equal(pendiente.pending, true);
  assert.equal(llamado, false, "ni siquiera el valido toca el proveedor sin aprobacion");
});

test("github.merge-pull-request rejects a merge method the repository did not ask for", async () => {
  let llamado = false;
  const { executeAction } = setup({
    seed: { "connector-config-github": { baseUrl: "https://api.github.com", token: "t" } },
    request: async () => { llamado = true; return {}; },
  });

  await assert.rejects(
    () => executeAction({ connectionId: "github", actionId: "merge-pull-request",
      input: { project: "octo/lintaya", number: 11, method: "fast-forward" } }),
    (error) => error.code === "BAD_REQUEST",
  );
  assert.equal(llamado, false);
});

test("github.create-pull-request needs both branches stated and sends them as given", async () => {
  let calledWith = null;
  const { executeAction } = setup({
    seed: { "connector-config-github": { baseUrl: "https://api.github.com", token: "t" } },
    request: async (baseUrl, token, path, method, body) => {
      calledWith = { path, method, body };
      return { number: 11, title: "arreglo", state: "open", draft: false,
        head: { ref: "fix" }, base: { ref: "main" },
        html_url: "https://github.com/octo/lintaya/pull/11", created_at: "2026-09-11T12:00:00Z" };
    },
  });

  const creado = await executeAction({
    connectionId: "github", actionId: "create-pull-request",
    input: { project: "octo/lintaya", title: "arreglo", head: "fix", base: "main", body: "por que" },
  });

  assert.equal(creado.ok, true);
  assert.equal(calledWith.path, "/repos/octo/lintaya/pulls");
  assert.equal(calledWith.method, "POST");
  assert.deepEqual(calledWith.body, { title: "arreglo", head: "fix", base: "main", body: "por que" });
  assert.equal(creado.result.number, 11);
  assert.equal(creado.result.webUrl, "https://github.com/octo/lintaya/pull/11");

  // Sin base no se adivina "main": abrir contra la rama equivocada se descubre
  // cuando alguien ya lo reviso.
  calledWith = null;
  await assert.rejects(
    () => executeAction({ connectionId: "github", actionId: "create-pull-request",
      input: { project: "octo/lintaya", title: "arreglo", head: "fix" } }),
    (error) => error.code === "BAD_REQUEST",
  );
  assert.equal(calledWith, null, "sin rama destino no sale ninguna peticion");
});

test("github.update-pull-request patches only the fields it was given", async () => {
  let calledWith = null;
  const { executeAction } = setup({
    seed: { "connector-config-github": { baseUrl: "https://api.github.com", token: "t" } },
    request: async (baseUrl, token, path, method, body) => {
      calledWith = { path, method, body };
      return { number: 10, title: "nuevo titulo", state: "open",
        html_url: "https://github.com/octo/lintaya/pull/10", updated_at: "2026-09-11T12:00:00Z" };
    },
  });

  const soloTitulo = await executeAction({
    connectionId: "github", actionId: "update-pull-request",
    input: { project: "octo/lintaya", number: 10, title: "nuevo titulo" },
  });

  assert.equal(soloTitulo.ok, true);
  assert.equal(calledWith.path, "/repos/octo/lintaya/pulls/10");
  assert.equal(calledWith.method, "PATCH");
  // Pedir solo el titulo no debe mandar un body vacio: eso borraria la
  // descripcion del pull request sin que nadie lo haya pedido.
  assert.deepEqual(calledWith.body, { title: "nuevo titulo" });
  assert.equal(soloTitulo.result.title, "nuevo titulo");

  // Sin titulo ni descripcion no hay nada que escribir, y el esquema lo frena
  // antes de que salga la peticion.
  calledWith = null;
  await assert.rejects(
    () => executeAction({ connectionId: "github", actionId: "update-pull-request", input: { project: "octo/lintaya", number: 10 } }),
    (error) => error.code === "BAD_REQUEST",
  );
  assert.equal(calledWith, null, "una entrada sin cambios no llega al proveedor");
});

test("github.approve-pull-request submits an APPROVE review and validates its input", async () => {
  let calledWith = null;
  const { executeAction } = setup({
    seed: { "connector-config-github": { baseUrl: "https://api.github.com", token: "t" } },
    request: async (baseUrl, token, path, method, body) => {
      calledWith = { path, method, body };
      return { id: 99, state: "APPROVED", user: { login: "reviewer" },
        submitted_at: "2026-09-11T10:00:00Z", html_url: "https://github.com/octo/lintaya/pull/10#pullrequestreview-99" };
    },
  });

  const result = await executeAction({
    connectionId: "github", actionId: "approve-pull-request",
    input: { project: "octo/lintaya", number: 10, body: "looks good" },
  });

  assert.deepEqual(calledWith, {
    path: "/repos/octo/lintaya/pulls/10/reviews",
    method: "POST",
    body: { event: "APPROVE", body: "looks good" },
  });
  assert.equal(result.ok, true);
  assert.equal(result.result.state, "APPROVED");
  assert.equal(result.result.reviewer, "reviewer");

  // Sin repositorio no hay a quien aprobar: el esquema tiene que frenarlo antes
  // de que salga una peticion.
  calledWith = null;
  await assert.rejects(
    () => executeAction({ connectionId: "github", actionId: "approve-pull-request", input: { number: 10 } }),
    (error) => error.code === "BAD_REQUEST",
  );
  assert.equal(calledWith, null, "una entrada invalida no llega al proveedor");
});

test("github.create-repository posts through the real client function", async () => {
  let calledWith = null;
  const { executeAction } = setup({
    seed: { "connector-config-github": { baseUrl: "https://api.github.com", token: "t" } },
    request: async (baseUrl, token, path, method, body) => {
      calledWith = { path, method, body };
      return { id: 7, name: "lintaya", full_name: "octo/lintaya", private: true,
        html_url: "https://github.com/octo/lintaya", clone_url: "https://github.com/octo/lintaya.git",
        ssh_url: "git@github.com:octo/lintaya.git", default_branch: "main" };
    },
  });

  const result = await executeAction({
    connectionId: "github",
    actionId: "create-repository",
    input: { name: "lintaya", private: true },
  });

  assert.equal(result.ok, true);
  assert.equal(result.result.fullName, "octo/lintaya");
  assert.equal(result.result.private, true);
  assert.equal(calledWith.path, "/user/repos");
  assert.equal(calledWith.method, "POST");
  assert.equal(calledWith.body.auto_init, false);
});

test("github.create-repository refuses to run without an explicit visibility", async () => {
  let requested = false;
  const { executeAction } = setup({
    seed: { "connector-config-github": { baseUrl: "https://api.github.com", token: "t" } },
    request: async () => { requested = true; return {}; },
  });

  // Schema validation rejects it, so the caller has to say private true or
  // false and nothing reaches GitHub in the meantime.
  await assert.rejects(
    () => executeAction({ connectionId: "github", actionId: "create-repository", input: { name: "lintaya" } }),
    (error) => error.code === "BAD_REQUEST",
  );
  assert.equal(requested, false);
});

test("github.set-actions-variables creates new variables and updates the ones GitHub already has", async () => {
  const calls = [];
  const { executeAction } = setup({
    seed: { "connector-config-github": { baseUrl: "https://api.github.com", token: "t" } },
    request: async (baseUrl, token, path, method, body) => {
      calls.push({ path, method, body });
      if (method === "POST" && body.name === "SITE_BUCKET") {
        const error = new Error("HTTP 409: Already exists");
        error.status = 409;
        throw error;
      }
      return null;
    },
  });

  const result = await executeAction({
    connectionId: "github",
    actionId: "set-actions-variables",
    input: { project: "octo/site", variables: { AWS_REGION: "us-east-1", SITE_BUCKET: "site-bucket" } },
  });

  assert.equal(result.ok, true);
  assert.deepEqual(result.result, { project: "octo/site", created: ["AWS_REGION"], updated: ["SITE_BUCKET"] });
  assert.deepEqual(calls, [
    { path: "/repos/octo/site/actions/variables", method: "POST", body: { name: "AWS_REGION", value: "us-east-1" } },
    { path: "/repos/octo/site/actions/variables", method: "POST", body: { name: "SITE_BUCKET", value: "site-bucket" } },
    { path: "/repos/octo/site/actions/variables/SITE_BUCKET", method: "PATCH", body: { name: "SITE_BUCKET", value: "site-bucket" } },
  ]);
});

test("github.set-actions-variables surfaces errors other than 409 instead of retrying as an update", async () => {
  const calls = [];
  const { executeAction } = setup({
    seed: { "connector-config-github": { baseUrl: "https://api.github.com", token: "t" } },
    request: async (baseUrl, token, path, method) => {
      calls.push(method);
      const error = new Error("HTTP 403: Resource not accessible by personal access token");
      error.status = 403;
      throw error;
    },
  });

  const result = await executeAction({
    connectionId: "github",
    actionId: "set-actions-variables",
    input: { project: "octo/site", variables: { AWS_REGION: "us-east-1" } },
  }).catch((error) => ({ ok: false, error }));
  assert.equal(result.ok, false);
  assert.deepEqual(calls, ["POST"]);
});

test("github.set-actions-variables rejects names GitHub would refuse, and empty batches, before writing anything", async () => {
  for (const variables of [{ OK_NAME: "x", GITHUB_TOKEN: "x" }, { OK_NAME: "x", "1BAD": "x" }, { OK_NAME: "x", "has-dash": "x" }, {}]) {
    let requested = false;
    const { executeAction } = setup({
      seed: { "connector-config-github": { baseUrl: "https://api.github.com", token: "t" } },
      request: async () => { requested = true; return null; },
    });
    await assert.rejects(
      () => executeAction({ connectionId: "github", actionId: "set-actions-variables", input: { project: "octo/site", variables } }),
      (error) => error.code === "BAD_REQUEST",
    );
    assert.equal(requested, false);
  }
});
test("github.enable-dependabot turns on alerts before security updates", async () => {
  const calls = [];
  const { executeAction } = setup({
    seed: { "connector-config-github": { baseUrl: "https://api.github.com", token: "t" } },
    request: async (baseUrl, token, path, method) => { calls.push(`${method} ${path}`); return null; },
  });

  const result = await executeAction({ connectionId: "github", actionId: "enable-dependabot", input: { project: "octo/site" } });

  assert.equal(result.ok, true);
  assert.deepEqual(result.result, { project: "octo/site", alerts: true, securityUpdates: true });
  assert.deepEqual(calls, ["PUT /repos/octo/site/vulnerability-alerts", "PUT /repos/octo/site/automated-security-fixes"]);
});

test("github.enable-dependabot can turn on alerts only", async () => {
  const calls = [];
  const { executeAction } = setup({
    seed: { "connector-config-github": { baseUrl: "https://api.github.com", token: "t" } },
    request: async (baseUrl, token, path, method) => { calls.push(`${method} ${path}`); return null; },
  });

  const result = await executeAction({ connectionId: "github", actionId: "enable-dependabot", input: { project: "octo/site", securityUpdates: false } });

  assert.deepEqual(result.result, { project: "octo/site", alerts: true, securityUpdates: false });
  assert.deepEqual(calls, ["PUT /repos/octo/site/vulnerability-alerts"]);
});

test("github.run-workflow dispatches on the given ref and returns the run GitHub started", async () => {
  let calledWith = null;
  const { executeAction } = setup({
    seed: { "connector-config-github": { baseUrl: "https://api.github.com", token: "t" } },
    request: async (baseUrl, token, path, method, body) => {
      calledWith = { path, method, body };
      return { workflow_run_id: 4242, run_url: "https://api.github.com/repos/octo/site/actions/runs/4242", html_url: "https://github.com/octo/site/actions/runs/4242" };
    },
  });

  const result = await executeAction({
    connectionId: "github",
    actionId: "run-workflow",
    input: { project: "octo/site", workflow: "deploy.yml", ref: "main" },
  });

  assert.equal(result.ok, true);
  assert.deepEqual(result.result, {
    project: "octo/site", workflow: "deploy.yml", ref: "main", runId: 4242, webUrl: "https://github.com/octo/site/actions/runs/4242",
  });
  assert.deepEqual(calledWith, {
    path: "/repos/octo/site/actions/workflows/deploy.yml/dispatches",
    method: "POST",
    body: { ref: "main", return_run_details: true },
  });
});

test("github.run-workflow still succeeds when GitHub answers 204 without run details", async () => {
  const { executeAction } = setup({
    seed: { "connector-config-github": { baseUrl: "https://api.github.com", token: "t" } },
    request: async () => "",
  });
  const result = await executeAction({
    connectionId: "github",
    actionId: "run-workflow",
    input: { project: "octo/site", workflow: "deploy.yml", ref: "main", inputs: { environment: "staging" } },
  });
  assert.equal(result.ok, true);
  assert.equal(result.result.runId, null);
  assert.equal(result.result.webUrl, null);
});

test("github.run-workflow needs an explicit ref and a plain workflow name before calling GitHub", async () => {
  for (const input of [
    { project: "octo/site", workflow: "deploy.yml" },
    { project: "octo/site", workflow: "../../other/deploy.yml", ref: "main" },
    { project: "octo/site", workflow: "deploy", ref: "main" },
  ]) {
    let requested = false;
    const { executeAction } = setup({
      seed: { "connector-config-github": { baseUrl: "https://api.github.com", token: "t" } },
      request: async () => { requested = true; return ""; },
    });
    await assert.rejects(
      () => executeAction({ connectionId: "github", actionId: "run-workflow", input }),
      (error) => error.code === "BAD_REQUEST",
    );
    assert.equal(requested, false);
  }
});
