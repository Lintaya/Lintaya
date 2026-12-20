const {
  buildHttpUrl,
  collectPages,
  requestJson,
} = require("../../sdk");

const DEFAULT_BASE_URL = "https://api.github.com";
const GITHUB_PROJECT_PATTERN = "^(?!\\.{1,2}/)[A-Za-z0-9_.-]+/(?!\\.{1,2}$)[A-Za-z0-9_.-]+$";

// The value picks the endpoint, and an action's effect was assigned for one endpoint.
function githubRepositoryPath(project) {
  if (typeof project !== "string" || !new RegExp(GITHUB_PROJECT_PATTERN).test(project)) {
    throw new Error("project must be a repository in owner/name form");
  }
  return `/repos/${project}`;
}

function buildGithubUrl(baseUrl, apiPath) {
  return buildHttpUrl(baseUrl || DEFAULT_BASE_URL, apiPath);
}

function githubRequest(baseUrl, token, apiPath, method = "GET", body = null, extraHeaders = null, responseType = "json") {
  return requestJson({
    baseUrl: baseUrl || DEFAULT_BASE_URL,
    path: apiPath,
    method,
    body,
    responseType,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "lintaya",
      ...(extraHeaders || {}),
    },
  });
}

function normalizeGithubRunStatus(run) {
  if (!run) return null;
  if (run.status !== "completed") {
    if (run.status === "in_progress") return "running";
    if (run.status === "queued") return "pending";
    return run.status;
  }
  const statuses = {
    success: "success",
    failure: "failed",
    cancelled: "canceled",
    timed_out: "failed",
    action_required: "failed",
    startup_failure: "failed",
  };
  return statuses[run.conclusion] || run.conclusion || null;
}

// Quien dio estrella, para el block "GitHub — estrellas". Solo repos publicos,
// propios (sin forks) y con alguna estrella: son los unicos que el block
// ensena, y asi un repo sin estrellas no cuesta ninguna llamada. GitHub ya no
// sirve esta lista sin autenticar; la cabecera star+json es la que trae la
// fecha. Tope de 3 paginas (300) por repo para que un repo muy popular no
// alargue la sincronizacion; y un fallo aqui no tumba el resto del sync.
const STARGAZER_PAGES = 3;

async function collectStargazers(cfg, projects, request) {
  const starred = projects.filter(p => p.visibility === "public" && !p.fork && p.stars > 0);
  const results = await Promise.all(starred.map(async (project) => {
    const people = [];
    try {
      for (let page = 1; page <= STARGAZER_PAGES; page += 1) {
        const batch = await request(cfg.baseUrl, cfg.token,
          `/repos/${project.id}/stargazers?per_page=100&page=${page}`, "GET", null,
          { Accept: "application/vnd.github.star+json" });
        const list = Array.isArray(batch) ? batch : [];
        people.push(...list);
        if (list.length < 100) break;
      }
    } catch {
      return [];
    }
    return people
      .filter(entry => entry?.user?.login)
      .map(entry => ({
        projectId: project.id,
        projectName: project.name,
        login: entry.user.login,
        avatarUrl: entry.user.avatar_url || null,
        url: entry.user.html_url || null,
        starredAt: entry.starred_at || null,
      }));
  }));
  return results.flat().sort((a, b) => Date.parse(b.starredAt || 0) - Date.parse(a.starredAt || 0));
}

async function syncGithub(cfg, options = {}) {
  const request = options.request || githubRequest;
  const repositoryPages = await collectPages({
    maxPages: 10,
    initialCursor: 1,
    fetchPage: page => request(
      cfg.baseUrl,
      cfg.token,
      `/user/repos?per_page=100&page=${page}&sort=updated&affiliation=owner,collaborator,organization_member`,
    ),
    getItems: response => Array.isArray(response) ? response : [],
    getNext: (_response, batch, page) => batch.length === 100 ? page + 1 : null,
  });
  const repoList = repositoryPages.items;

  const allDeployments = [];
  const allCommits = [];
  const allPullRequests = [];
  const allIssues = [];
  const projects = await Promise.all(repoList.map(async (repository) => {
    const owner = repository.owner?.login || String(repository.full_name || "").split("/")[0];
    const name = repository.name;
    const branch = repository.default_branch || "main";
    let deployments = [];
    let lastCommit = null;

    try {
      const data = await request(cfg.baseUrl, cfg.token, `/repos/${owner}/${name}/deployments?per_page=10`);
      deployments = Array.isArray(data) ? data : [];
      for (const deployment of deployments) {
        allDeployments.push({
          id: deployment.id,
          projectId: repository.full_name,
          projectName: repository.name,
          environment: deployment.environment || "—",
          status: deployment.state || deployment.environment || "—",
          ref: deployment.ref,
          sha: (deployment.sha || "").slice(0, 8),
          user: deployment.creator?.login || null,
          createdAt: deployment.created_at,
          finishedAt: deployment.updated_at || null,
          webUrl: repository.html_url,
        });
      }
    } catch {}

    try {
      const commits = await request(
        cfg.baseUrl,
        cfg.token,
        `/repos/${owner}/${name}/commits?per_page=5&sha=${encodeURIComponent(branch)}`,
      );
      const list = Array.isArray(commits) ? commits : [];
      for (const commit of list) {
        allCommits.push({
          id: (commit.sha || "").slice(0, 8),
          title: (commit.commit?.message || "").split("\n")[0],
          author: commit.commit?.author?.name || null,
          date: commit.commit?.author?.date,
          projectId: repository.full_name,
          projectName: repository.name,
          webUrl: commit.html_url,
        });
      }
      if (list[0]) {
        lastCommit = {
          sha: (list[0].sha || "").slice(0, 8),
          message: (list[0].commit?.message || "").split("\n")[0],
          when: list[0].commit?.author?.date,
        };
      }
    } catch {}

    let pipelineStatus = null;
    try {
      const runs = await request(
        cfg.baseUrl,
        cfg.token,
        `/repos/${owner}/${name}/actions/runs?branch=${encodeURIComponent(branch)}&per_page=1`,
      );
      pipelineStatus = normalizeGithubRunStatus(runs?.workflow_runs?.[0]);
    } catch {}

    let openMRs = 0;
    try {
      const pullRequests = await request(
        cfg.baseUrl,
        cfg.token,
        `/repos/${owner}/${name}/pulls?state=open&per_page=100`,
      );
      const list = Array.isArray(pullRequests) ? pullRequests : [];
      openMRs = list.length;
      // Esta llamada ya se hacía para contar; quedarse con la lista no cuesta
      // ninguna petición extra y es lo que alimenta el block de pull requests.
      for (const pullRequest of list) {
        allPullRequests.push({
          id: `${repository.full_name}#${pullRequest.number}`,
          number: pullRequest.number,
          title: pullRequest.title,
          projectId: repository.full_name,
          projectName: repository.name,
          draft: !!pullRequest.draft,
          author: pullRequest.user?.login || null,
          sourceBranch: pullRequest.head?.ref || null,
          targetBranch: pullRequest.base?.ref || null,
          createdAt: pullRequest.created_at,
          updatedAt: pullRequest.updated_at,
          webUrl: pullRequest.html_url,
        });
      }
    } catch {}

    // A diferencia de los pull requests, esto es una llamada nueva por
    // repositorio: nada la pedia antes. Es el precio de tener el block de
    // issues, y se paga una vez por sync, no por cada vista.
    try {
      const issues = await request(
        cfg.baseUrl,
        cfg.token,
        `/repos/${owner}/${name}/issues?state=open&per_page=100`,
      );
      // GitHub modela sus pull requests como issues: sin este filtro el block
      // de issues repetiria entero el de pull requests.
      for (const issue of (Array.isArray(issues) ? issues : []).filter(candidate => !candidate.pull_request)) {
        allIssues.push({
          id: `${repository.full_name}#${issue.number}`,
          number: issue.number,
          title: issue.title,
          projectId: repository.full_name,
          projectName: repository.name,
          author: issue.user?.login || null,
          labels: (issue.labels || []).map(label => typeof label === "string" ? label : label?.name).filter(Boolean),
          assignees: (issue.assignees || []).map(person => person?.login).filter(Boolean),
          comments: issue.comments || 0,
          createdAt: issue.created_at,
          updatedAt: issue.updated_at,
          webUrl: issue.html_url,
        });
      }
    } catch {}

    // GitHub's tags endpoint isn't date-sorted, so a plain tag list can't
    // reliably surface the newest one with a single call — try the formal
    // "Releases" feature first (already sorted, newest first) and only fall
    // back to the first tag (best-effort, no date) when the repo has tags
    // but never published a Release.
    let latestTag = null;
    try {
      const release = await request(cfg.baseUrl, cfg.token, `/repos/${owner}/${name}/releases/latest`);
      if (release?.tag_name) latestTag = { name: release.tag_name, when: release.published_at || release.created_at || null };
    } catch {}
    if (!latestTag) {
      try {
        const tags = await request(cfg.baseUrl, cfg.token, `/repos/${owner}/${name}/tags?per_page=1`);
        const tag = Array.isArray(tags) ? tags[0] : null;
        if (tag?.name) latestTag = { name: tag.name, when: null };
      } catch {}
    }

    return {
      id: repository.full_name,
      name: repository.name,
      path: repository.full_name,
      webUrl: repository.html_url,
      cloneUrl: repository.clone_url,
      deploymentCount: deployments.length,
      lastActivityAt: repository.pushed_at || repository.updated_at,
      description: repository.description || "",
      defaultBranch: branch,
      group: owner || "—",
      topics: repository.topics || [],
      visibility: repository.private ? "private" : "public",
      // Viene en la misma respuesta de /user/repos: contarlas no cuesta una
      // llamada mas. Quien las dio si necesita otra (ver /stargazers).
      stars: Number.isFinite(repository.stargazers_count) ? repository.stargazers_count : null,
      pipelineStatus,
      language: repository.language || null,
      openMRs,
      lastCommit,
      latestTag,
      fork: !!repository.fork,
    };
  }));

  allDeployments.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  allCommits.sort((a, b) => new Date(b.date) - new Date(a.date));
  allPullRequests.sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt));
  allIssues.sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt));
  const stargazers = await collectStargazers(cfg, projects, request);
  return {
    projects, deployments: allDeployments, commits: allCommits, pullRequests: allPullRequests, issues: allIssues, stargazers,
    pagination: { projects: { pages: repositoryPages.pageCount, truncated: repositoryPages.truncated } },
  };
}

// Creates a repository under the token's own account, or under `org` when the
// repository must belong to an organization. GitHub answers 201 with the full
// repository object; only the fields Lintaya actually shows are returned.
async function createGithubRepository(cfg, input, options = {}) {
  const request = options.request || githubRequest;
  const name = String(input?.name || "").trim();
  if (!name) throw new Error("name is required");
  const org = String(input?.org || "").trim();

  const body = {
    name,
    // Private unless the caller explicitly said otherwise. A public repository
    // is not reversible in practice — it can be cloned, forked, and indexed
    // before anyone notices the mistake — so an absent or malformed flag must
    // never be read as "public".
    private: input?.private !== false,
    // An empty repository is what a migration pushes into; auto_init would add
    // a first commit that the local history then has to reconcile with.
    auto_init: input?.autoInit === true,
  };
  if (input?.description) body.description = String(input.description);

  const path = org ? `/orgs/${encodeURIComponent(org)}/repos` : "/user/repos";
  const repo = await request(cfg.baseUrl, cfg.token, path, "POST", body);
  return {
    id: repo?.id ?? null,
    name: repo?.name ?? name,
    fullName: repo?.full_name ?? null,
    private: Boolean(repo?.private),
    webUrl: repo?.html_url ?? null,
    cloneUrl: repo?.clone_url ?? null,
    sshUrl: repo?.ssh_url ?? null,
    defaultBranch: repo?.default_branch ?? null,
  };
}

// Creates or updates repository-level GitHub Actions variables (the `vars.*`
// a workflow reads). Variables are plain configuration — GitHub shows their
// values to anyone who can read the repository settings — so this is for
// things like a bucket name or a role ARN, never for credentials: those
// belong in Actions secrets, which this connector does not write.
//
// GitHub has no upsert: POST creates and answers 409 when the name is taken,
// PATCH updates and answers 404 when it is not. Creating first and updating
// on 409 costs one call for a new variable and two for an existing one.
async function setGithubActionsVariables(cfg, input, options = {}) {
  const request = options.request || githubRequest;
  const project = String(input?.project || "").trim();
  if (!project) throw new Error("project is required");
  const base = `${githubRepositoryPath(project)}/actions/variables`;
  const created = [];
  const updated = [];
  for (const [name, value] of Object.entries(input?.variables || {})) {
    try {
      await request(cfg.baseUrl, cfg.token, base, "POST", { name, value: String(value) });
      created.push(name);
    } catch (error) {
      if (error?.status !== 409) throw error;
      await request(cfg.baseUrl, cfg.token, `${base}/${encodeURIComponent(name)}`, "PATCH", { name, value: String(value) });
      updated.push(name);
    }
  }
  return { project, created, updated };
}

// Starts a workflow that declares `workflow_dispatch`. `workflow` is the file
// name (deploy.yml) or its numeric id; `ref` is the branch or tag to run it on
// and is required — the default branch is a guess, and running a deploy from
// the wrong branch is exactly the mistake to avoid.
//
// GitHub answers 204 with no body unless asked for the run's details, which it
// returns (workflow_run_id, run_url, html_url) when `return_run_details` is
// set; without them the caller would have to guess which of the next runs is
// this one. A 422 means the workflow has no workflow_dispatch trigger or the
// ref does not exist — GitHub's own message says which, so it is passed on.
async function dispatchGithubWorkflow(cfg, input, options = {}) {
  const request = options.request || githubRequest;
  const project = String(input?.project || "").trim();
  const workflow = String(input?.workflow || "").trim();
  const ref = String(input?.ref || "").trim();
  if (!project || !workflow || !ref) throw new Error("project, workflow and ref are required");
  const body = { ref, return_run_details: true };
  if (input?.inputs && Object.keys(input.inputs).length) body.inputs = input.inputs;
  const response = await request(cfg.baseUrl, cfg.token,
    `${githubRepositoryPath(project)}/actions/workflows/${encodeURIComponent(workflow)}/dispatches`, "POST", body);
  const details = response && typeof response === "object" ? response : {};
  return {
    project,
    workflow,
    ref,
    runId: Number.isInteger(details.workflow_run_id) ? details.workflow_run_id : null,
    webUrl: details.html_url || null,
  };
}

// Turns on Dependabot for a repository: alerts (PUT vulnerability-alerts, which
// also turns on the dependency graph it needs) and, unless the caller opts out,
// security updates (PUT automated-security-fixes — Dependabot opens PRs that
// bump vulnerable dependencies). Both answer 204 and are idempotent, so running
// it on a repository that already has them changes nothing.
//
// Alerts go first because security updates need them: GitHub answers 422 to
// automated-security-fixes on a repository whose alerts are off.
async function enableGithubDependabot(cfg, input, options = {}) {
  const request = options.request || githubRequest;
  const project = String(input?.project || "").trim();
  if (!project) throw new Error("project is required");
  const base = githubRepositoryPath(project);
  await request(cfg.baseUrl, cfg.token, `${base}/vulnerability-alerts`, "PUT");
  const securityUpdates = input?.securityUpdates !== false;
  if (securityUpdates) await request(cfg.baseUrl, cfg.token, `${base}/automated-security-fixes`, "PUT");
  return { project, alerts: true, securityUpdates };
}

module.exports = {
  DEFAULT_BASE_URL,
  GITHUB_PROJECT_PATTERN,
  dispatchGithubWorkflow,
  enableGithubDependabot,
  buildGithubUrl,
  createGithubRepository,
  githubRepositoryPath,
  setGithubActionsVariables,
  githubRequest,
  normalizeGithubRunStatus,
  syncGithub,
};
