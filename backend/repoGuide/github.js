// Fetches the small set of facts-bearing files needed to explain a repository.
//
// Rate-limit friendly by design:
//   - 4 GitHub REST API calls per repo (meta, commit SHA, tree, README)
//   - file contents come from raw.githubusercontent.com, which does not count
//     against the REST API rate limit.

const axios = require("axios");

const MAX_KEY_FILES = 25;
const MAX_FILE_BYTES = 20 * 1024;
// Manifests must be read whole: a cut-off package.json is not valid JSON, and the
// project would silently disappear from the guide (big monorepos have 40 KB+ ones).
const MAX_MANIFEST_BYTES = 256 * 1024;
const isManifest = (path) => /(^|\/)(package\.json|pyproject\.toml)$/i.test(path);
const MAX_TREE_PATHS = 20000;

// Files that tell us how a project is installed, configured and run.
const KEY_FILE_NAMES = new Set([
  "package.json",
  "pnpm-lock.yaml",
  "yarn.lock",
  "bun.lockb",
  "requirements.txt",
  "requirements-dev.txt",
  "pyproject.toml",
  "pipfile",
  "setup.py",
  "environment.yml",
  "uv.lock",
  "poetry.lock",
  "manage.py",
  "dockerfile",
  "docker-compose.yml",
  "docker-compose.yaml",
  "compose.yml",
  "compose.yaml",
  "makefile",
  ".env.example",
  ".env.sample",
  ".env.template",
  "env.example",
  ".env.local.example",
  "go.mod",
  "cargo.toml",
  "pom.xml",
  "build.gradle",
  "gemfile",
  "composer.json",
  "procfile",
  "vercel.json",
  "netlify.toml",
  ".flaskenv",
  // Read only when it sits in the repo root (see selectKeyFiles). We keep variable
  // NAMES from it, never values.
  ".env",
  ".nvmrc",
  ".python-version",
  "runtime.txt",
]);

// Lock files only matter for *which* package manager is used; we don't need their content.
const PRESENCE_ONLY = new Set(["pnpm-lock.yaml", "yarn.lock", "bun.lockb", "uv.lock", "poetry.lock"]);

/**
 * Accepts "owner/repo", "https://github.com/owner/repo", ".../repo.git",
 * ".../owner/repo/tree/main/src" and returns { owner, repo } or null.
 */
// A real repo URL is far shorter than this. Longer input is rejected before
// any parsing, so a huge query string can't keep the server busy.
const MAX_REPO_INPUT_LENGTH = 300;

function parseRepoInput(input) {
  const raw = String(input || "").trim();
  if (!raw || raw.length > MAX_REPO_INPUT_LENGTH) return null;

  // Plain string operations (no backtracking regexes) on user input.
  let cleaned = raw
    .replace(/^git@github\.com:/i, "")
    .replace(/^https?:\/\/(www\.)?github\.com\//i, "")
    .replace(/^github\.com\//i, "");
  const cut = cleaned.search(/[?#]/);
  if (cut !== -1) cleaned = cleaned.slice(0, cut);
  let end = cleaned.length;
  while (end > 0 && cleaned[end - 1] === "/") end -= 1;
  cleaned = cleaned.slice(0, end);

  const [owner, repoPart] = cleaned.split("/");
  const repo = (repoPart || "").replace(/\.git$/i, "");
  const valid = /^[A-Za-z0-9-]{1,39}$/;
  const validRepo = /^[A-Za-z0-9._-]{1,100}$/;

  if (!owner || !repo || !valid.test(owner) || !validRepo.test(repo)) return null;
  return { owner, repo };
}

const depthOf = (path) => path.split("/").length - 1;
const baseName = (path) => path.split("/").pop().toLowerCase();

// Example apps, docs and test fixtures are not "the project". Read them last.
const SIDE_FOLDER = /(^|\/)(examples?|samples?|demos?|docs?|tests?|__tests__|e2e|specs?|fixtures?|__fixtures__|playgrounds?|sandbox(?:es)?)\//;

/** Picks key files from the tree: root first, then up to 2 folders deep, skipping vendored code. */
function selectKeyFiles(paths) {
  const ignored = /(^|\/)(node_modules|vendor|dist|build|\.venv|venv|__pycache__|\.next|coverage)\//;

  return paths
    .filter((path) => depthOf(path) <= 2 && !ignored.test(path) && KEY_FILE_NAMES.has(baseName(path)))
    .filter((path) => baseName(path) !== ".env" || depthOf(path) === 0)
    .sort((a, b) => SIDE_FOLDER.test(a) - SIDE_FOLDER.test(b) || depthOf(a) - depthOf(b) || a.localeCompare(b))
    .slice(0, MAX_KEY_FILES);
}

/**
 * @param {{owner: string, repo: string}} ref
 * @param {import("axios").AxiosInstance} githubClient  pre-configured REST client (token, headers)
 * @param {{ rawClient?: import("axios").AxiosInstance }} [options]
 */
async function fetchRepoSnapshot({ owner, repo }, githubClient, { rawClient = axios } = {}) {
  const { data: meta } = await githubClient.get(`/repos/${owner}/${repo}`);
  const branch = meta.default_branch;

  const { data: commit } = await githubClient.get(`/repos/${owner}/${repo}/commits/${encodeURIComponent(branch)}`);
  const sha = commit.sha;

  const { data: tree } = await githubClient.get(`/repos/${owner}/${repo}/git/trees/${sha}`, {
    params: { recursive: 1 },
  });

  // GitHub lists the tree A-Z, so cutting it off at N entries used to drop root files
  // like package.json in big repos (uppercase and "." names sort first). Keep the
  // shallowest entries instead: setup files live near the root.
  const allEntries = tree.tree || [];
  const entries = [...allEntries]
    .sort((a, b) => depthOf(a.path) - depthOf(b.path) || (a.path < b.path ? -1 : 1))
    .slice(0, MAX_TREE_PATHS);
  const totalFiles = allEntries.filter((e) => e.type === "blob").length;
  const paths = entries.filter((e) => e.type === "blob").map((e) => e.path);
  const dirs = entries.filter((e) => e.type === "tree").map((e) => e.path);

  let readme = "";
  let readmePath = null;
  try {
    const { data } = await githubClient.get(`/repos/${owner}/${repo}/readme`, {
      headers: { Accept: "application/vnd.github.raw+json" },
      responseType: "text",
      transformResponse: [(body) => body],
    });
    readme = String(data || "").slice(0, MAX_FILE_BYTES);
    readmePath = paths.find((p) => /^readme(\.[a-z]+)?$/i.test(p)) || "README.md";
  } catch (error) {
    if (error.response?.status !== 404) throw error;
  }

  const files = {};
  const keyFiles = selectKeyFiles(paths);
  await Promise.all(
    keyFiles.map(async (path) => {
      if (PRESENCE_ONLY.has(baseName(path))) {
        files[path] = "";
        return;
      }
      try {
        const url = `https://raw.githubusercontent.com/${owner}/${repo}/${sha}/${path.split("/").map(encodeURIComponent).join("/")}`;
        const { data } = await rawClient.get(url, {
          responseType: "text",
          transformResponse: [(body) => body],
          timeout: 8000,
        });
        files[path] = String(data || "").slice(0, isManifest(path) ? MAX_MANIFEST_BYTES : MAX_FILE_BYTES);
      } catch {
        // A file we can't read is simply left out; facts will say what's missing.
      }
    })
  );

  return {
    owner,
    repo,
    sha,
    branch,
    meta: {
      fullName: meta.full_name,
      description: meta.description || "",
      homepage: meta.homepage || "",
      language: meta.language || "",
      topics: meta.topics || [],
      license: meta.license?.spdx_id && meta.license.spdx_id !== "NOASSERTION" ? meta.license.spdx_id : null,
      stars: meta.stargazers_count || 0,
      archived: Boolean(meta.archived),
      htmlUrl: meta.html_url,
    },
    paths,
    dirs,
    totalFiles,
    treeTruncated: Boolean(tree.truncated) || allEntries.length > MAX_TREE_PATHS,
    readme,
    readmePath,
    files,
  };
}

module.exports = { parseRepoInput, selectKeyFiles, fetchRepoSnapshot, KEY_FILE_NAMES };
