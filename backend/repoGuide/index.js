// Repo Guide: "paste a repo URL, get a grounded, step-by-step guide".
//
// Pipeline: parse URL -> fetch snapshot (GitHub) -> extract facts (code, no AI)
//           -> explain with LLM -> validate against facts -> cache by commit SHA.

const { parseRepoInput, fetchRepoSnapshot } = require("./github");
const { extractFacts } = require("./facts");
const { explainRepo } = require("./llm");

const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const CACHE_MAX_ENTRIES = 200;
const guideCache = new Map(); // key: owner/repo@sha (lower-case)

function cacheGet(key) {
  const hit = guideCache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.at > CACHE_TTL_MS) {
    guideCache.delete(key);
    return null;
  }
  return hit.value;
}

function cacheSet(key, value) {
  if (guideCache.size >= CACHE_MAX_ENTRIES) guideCache.delete(guideCache.keys().next().value);
  guideCache.set(key, { at: Date.now(), value });
}

class RepoGuideError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

/**
 * @returns {Promise<{ result: object, cached: boolean }>}
 */
async function generateRepoGuide(input, { githubClient, rawClient, explain = explainRepo } = {}) {
  const ref = parseRepoInput(input);
  if (!ref) throw new RepoGuideError(400, "Enter a GitHub repository like owner/repo or https://github.com/owner/repo");

  let snapshot;
  try {
    snapshot = await fetchRepoSnapshot(ref, githubClient, { rawClient });
  } catch (error) {
    const status = error.response?.status;
    if (status === 404) throw new RepoGuideError(404, "Repository not found (it may be private or misspelled).");
    if (status === 403 || status === 429) throw new RepoGuideError(429, "GitHub rate limit reached. Please try again in a few minutes.");
    if (status === 409) throw new RepoGuideError(422, "This repository is empty.");
    throw new RepoGuideError(502, "Could not read the repository from GitHub.");
  }

  const key = `${snapshot.owner}/${snapshot.repo}@${snapshot.sha}`.toLowerCase();
  const cached = cacheGet(key);
  if (cached) return { result: cached, cached: true };

  const facts = extractFacts(snapshot);
  const { guide, source, model, warning } = await explain(facts, snapshot.readme);

  const result = {
    repo: facts.repo,
    sha: snapshot.sha,
    url: snapshot.meta.htmlUrl,
    description: facts.description,
    stars: snapshot.meta.stars,
    license: facts.license,
    archived: facts.archived,
    generatedBy: source,
    model: model || null,
    warning: warning || null,
    guide,
    facts: {
      stack: facts.stack,
      projects: facts.projects.map((p) => ({ dir: p.dir, kind: p.kind, frameworks: p.frameworks, packageManager: p.packageManager || null })),
      deploy: facts.deploy,
      tests: facts.tests,
      ci: facts.ci,
      fileCount: facts.fileCount,
      treeTruncated: facts.treeTruncated,
      readmePath: facts.readmePath,
    },
    generatedAt: new Date().toISOString(),
  };

  // Only cache AI results: a facts-only fallback should be retried next time.
  if (source === "ai") cacheSet(key, result);
  return { result, cached: false };
}

module.exports = { generateRepoGuide, RepoGuideError, _guideCache: guideCache };
