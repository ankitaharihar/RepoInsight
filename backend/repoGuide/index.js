// Repo Guide: "paste a repo URL, get a grounded, step-by-step guide".
//
// Pipeline: parse URL -> fetch snapshot (GitHub) -> extract facts (code, no AI)
//           -> explain with LLM -> validate against facts -> cache by commit SHA
//           (MongoDB when available, see store.js).

const { parseRepoInput, fetchRepoSnapshot } = require("./github");
const { extractFacts } = require("./facts");
const { explainRepo } = require("./llm");

const store = require("./store");
const { buildFallbackGuide } = require("./llm");

// Vercel stops the function at 60s (vercel.json maxDuration). Keep the whole
// request under that so the user always gets an answer, even a facts-only one.
const TOTAL_BUDGET_MS = 48000;
// The quick preview saves what it read from GitHub for a few minutes, so the AI
// request that follows doesn't download a huge repo a second time.
const PREP_TTL_MS = 10 * 60 * 1000;

class RepoGuideError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

/**
 * @returns {Promise<{ result: object, cached: boolean }>}
 */
async function generateRepoGuide(input, { githubClient, rawClient, explain = explainRepo, cache = store, factsOnly = false } = {}) {
  const startedAt = Date.now();
  const ref = parseRepoInput(input);
  if (!ref) throw new RepoGuideError(400, "Enter a GitHub repository like owner/repo or https://github.com/owner/repo");

  const prepKey = `prep:${ref.owner}/${ref.repo}`.toLowerCase();
  let prepared = factsOnly ? null : await cache.cacheGet(prepKey);
  if (prepared && Date.now() - prepared.at > PREP_TTL_MS) prepared = null;

  let info;
  let facts;
  if (prepared) {
    ({ info, facts } = prepared);
  } else {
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
    facts = extractFacts(snapshot);
    info = { owner: snapshot.owner, repo: snapshot.repo, sha: snapshot.sha, htmlUrl: snapshot.meta.htmlUrl, stars: snapshot.meta.stars, readme: snapshot.readme };
  }

  const key = `${info.owner}/${info.repo}@${info.sha}`.toLowerCase();
  const cached = await cache.cacheGet(key);
  if (cached) return { result: cached, cached: true };

  if (factsOnly && !prepared) await cache.cacheSet(prepKey, { at: Date.now(), info, facts });

  // factsOnly: instant preview built without the AI (shown while the AI writes).
  const { guide, source, model, warning } = factsOnly
    ? { guide: buildFallbackGuide(facts), source: "facts-only" }
    : await explain(facts, info.readme, { deadline: startedAt + TOTAL_BUDGET_MS });

  const result = {
    repo: facts.repo,
    sha: info.sha,
    url: info.htmlUrl,
    description: facts.description,
    stars: info.stars,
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
      repoType: facts.repoType,
    },
    generatedAt: new Date().toISOString(),
  };

  // Only cache AI results: a facts-only fallback should be retried next time.
  if (source === "ai") await cache.cacheSet(key, result);
  return { result, cached: false };
}

module.exports = { generateRepoGuide, RepoGuideError };
