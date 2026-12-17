// Deterministic fact extraction: reads config files and the file tree and turns
// them into facts that each carry the file they came from (`source`).
//
// The LLM never invents setup commands: it may only explain facts found here
// or commands written in the README. This is what keeps the guide grounded.

const dirOf = (path) => (path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "");
const joinPath = (dir, name) => (dir ? `${dir}/${name}` : name);
const lower = (s) => String(s || "").toLowerCase();
const depthOfPath = (path) => path.split("/").length - 1;

const NODE_FRAMEWORKS = [
  ["next", "Next.js"],
  ["react", "React"],
  ["vue", "Vue"],
  ["svelte", "Svelte"],
  ["@angular/core", "Angular"],
  ["vite", "Vite"],
  ["express", "Express"],
  ["@nestjs/core", "NestJS"],
  ["fastify", "Fastify"],
  ["electron", "Electron"],
  ["react-native", "React Native"],
  ["tailwindcss", "Tailwind CSS"],
  ["mongoose", "MongoDB (Mongoose)"],
  ["prisma", "Prisma"],
  ["@prisma/client", "Prisma"],
  ["typescript", "TypeScript"],
  ["jest", "Jest"],
  ["vitest", "Vitest"],
];

const PYTHON_FRAMEWORKS = [
  ["django", "Django"],
  ["fastapi", "FastAPI"],
  ["flask", "Flask"],
  ["streamlit", "Streamlit"],
  ["gradio", "Gradio"],
  ["langchain", "LangChain"],
  ["llama-index", "LlamaIndex"],
  ["openai", "OpenAI SDK"],
  ["transformers", "Hugging Face Transformers"],
  ["torch", "PyTorch"],
  ["tensorflow", "TensorFlow"],
  ["scikit-learn", "scikit-learn"],
  ["pandas", "pandas"],
  ["chromadb", "ChromaDB"],
  ["python-telegram-bot", "python-telegram-bot"],
  ["sqlalchemy", "SQLAlchemy"],
  ["pytest", "pytest"],
];

const ENV_EXAMPLE_NAMES = new Set([".env.example", ".env.sample", ".env.template", "env.example", ".env.local.example"]);
// Files that mean "this repo has code to run". A repo with none of these is
// documentation (roadmaps, link lists, notes) and needs no install/tests/CI.
const CODE_FILE = /\.(m?[jt]sx?|cjs|py|ipynb|java|kt|go|rs|rb|php|cs|c|cc|cpp|h|hpp|swift|dart|scala|sh|ps1|html?|vue|svelte|sql|r|lua|ex|exs)$/i;

const ENTRY_CANDIDATES = ["main.py", "app.py", "bot.py", "run.py", "server.py", "manage.py", "index.js", "server.js", "app.js", "main.go"];

function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** Requirement names from requirements.txt-style text (versions and extras stripped). */
function parseRequirements(text) {
  return String(text || "")
    .split(/\r?\n/)
    .map((line) => line.split("#")[0].trim())
    .filter((line) => line && !line.startsWith("-"))
    .map((line) => lower(line.split(/[<>=!~;\[\s]/)[0]))
    .filter(Boolean);
}

/** Dependency names declared in pyproject.toml (PEP 621 list or Poetry table). Best-effort, no TOML parser needed. */
function parsePyprojectDeps(text) {
  const names = new Set();
  const listMatch = String(text).match(/dependencies\s*=\s*\[([\s\S]*?)\]/);
  if (listMatch) {
    for (const m of listMatch[1].matchAll(/["']([A-Za-z0-9_.\-]+)/g)) names.add(lower(m[1]));
  }
  const poetry = String(text).match(/\[tool\.poetry\.dependencies\]([\s\S]*?)(\n\[|$)/);
  if (poetry) {
    for (const m of poetry[1].matchAll(/^\s*([A-Za-z0-9_.\-]+)\s*=/gm)) names.add(lower(m[1]));
  }
  names.delete("python");
  return [...names];
}

/** KEY names only: values are never returned, in case a real secret was committed. */
function parseEnvExample(text) {
  return String(text || "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("#"))
    .map((line) => line.replace(/^export\s+/, ""))
    .map((line) => {
      const idx = line.indexOf("=");
      if (idx <= 0) return null;
      const name = line.slice(0, idx).trim();
      const value = line.slice(idx + 1).trim();
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) return null;
      // A comment right above or after the value often explains the variable.
      return { name, hasDefault: value.length > 0 && !/^["']?["']?$/.test(value) };
    })
    .filter(Boolean);
}

function parseMakeTargets(text) {
  const targets = [];
  for (const m of String(text || "").matchAll(/^([A-Za-z0-9][A-Za-z0-9_.-]*)\s*:(?!=)/gm)) {
    if (!targets.includes(m[1])) targets.push(m[1]);
  }
  return targets.slice(0, 12);
}

function detectFrameworks(depNames, table) {
  const found = [];
  for (const [dep, label] of table) {
    if (depNames.some((d) => d === dep || d.startsWith(`${dep}[`)) && !found.includes(label)) found.push(label);
  }
  return found;
}

function nodePackageManager(dir, pathSet) {
  if (pathSet.has(joinPath(dir, "pnpm-lock.yaml")) || pathSet.has("pnpm-lock.yaml")) return "pnpm";
  if (pathSet.has(joinPath(dir, "yarn.lock")) || pathSet.has("yarn.lock")) return "yarn";
  for (const lock of ["bun.lock", "bun.lockb"]) {
    if (pathSet.has(joinPath(dir, lock)) || pathSet.has(lock)) return "bun";
  }
  return "npm";
}

function runScriptCommand(pm, script) {
  if (pm === "npm") return script === "start" || script === "test" ? `npm ${script}` : `npm run ${script}`;
  return `${pm} ${script === "start" ? "start" : `run ${script}`}`.replace("yarn run ", "yarn ");
}

function cdPrefix(dir) {
  return dir ? [`cd ${dir}`] : [];
}

function extractNodeProject(path, content, pathSet) {
  const pkg = parseJson(content);
  if (!pkg) return null;

  const dir = dirOf(path);
  const pm = nodePackageManager(dir, pathSet);
  const deps = Object.keys({ ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) }).map(lower);
  const scripts = pkg.scripts || {};
  const runScript = ["dev", "start", "serve"].find((s) => scripts[s]);
  const commands = [];

  commands.push({ purpose: "install", command: `${pm} install`, source: path });
  if (runScript) commands.push({ purpose: "run", command: runScriptCommand(pm, runScript), source: `${path} → scripts.${runScript}` });
  if (scripts.build) commands.push({ purpose: "build", command: runScriptCommand(pm, "build"), source: `${path} → scripts.build` });
  if (scripts.test && !/no test specified/.test(scripts.test)) {
    commands.push({ purpose: "test", command: runScriptCommand(pm, "test"), source: `${path} → scripts.test` });
  }

  return {
    dir: dir || ".",
    kind: "node",
    name: pkg.name || dir || "(root)",
    packageManager: pm,
    frameworks: detectFrameworks(deps, NODE_FRAMEWORKS),
    scripts: Object.keys(scripts).slice(0, 15),
    // What the run script actually does, so the AI can explain it (e.g. that the root
    // `dev` script already starts backend and frontend together with concurrently).
    runScriptBody: runScript ? String(scripts[runScript]).slice(0, 200) : null,
    nodeVersion: pkg.engines?.node || null,
    workspaces: Array.isArray(pkg.workspaces) ? pkg.workspaces : Array.isArray(pkg.workspaces?.packages) ? pkg.workspaces.packages : [],
    commands: commands.map((c) => ({ ...c, cd: cdPrefix(dir) })),
    source: path,
  };
}

function extractPythonProject(dir, files, pathSet, readme = "") {
  const reqPath = joinPath(dir, "requirements.txt");
  const pyprojectPath = joinPath(dir, "pyproject.toml");
  const pipfilePath = joinPath(dir, "Pipfile");
  const hasReq = reqPath in files;
  const hasPyproject = pyprojectPath in files;
  const hasPipfile = Object.keys(files).some((p) => lower(p) === lower(pipfilePath));
  if (!hasReq && !hasPyproject && !hasPipfile) return null;

  const deps = [
    ...(hasReq ? parseRequirements(files[reqPath]) : []),
    ...(hasPyproject ? parsePyprojectDeps(files[pyprojectPath]) : []),
  ];
  const pyproject = hasPyproject ? String(files[pyprojectPath]) : "";
  const commands = [];

  if (pathSet.has(joinPath(dir, "uv.lock"))) {
    commands.push({ purpose: "install", command: "uv sync", source: joinPath(dir, "uv.lock") });
  } else if (/\[tool\.poetry\]/.test(pyproject)) {
    commands.push({ purpose: "install", command: "poetry install", source: `${pyprojectPath} → [tool.poetry]` });
  } else if (hasReq) {
    commands.push({ purpose: "venv", command: "python -m venv .venv", source: reqPath });
    commands.push({ purpose: "install", command: "pip install -r requirements.txt", source: reqPath });
  } else if (hasPipfile) {
    commands.push({ purpose: "install", command: "pipenv install", source: pipfilePath });
  } else if (hasPyproject) {
    commands.push({ purpose: "install", command: "pip install -e .", source: pyprojectPath });
  }

  // Run commands for this project that the README documents (e.g. "python bot/bot.py").
  const readmeRunCommands = [];
  // "python app.py", "streamlit run Chatbot.py": the file must exist in the repo.
  for (const m of String(readme).matchAll(/\b(?:python3?|streamlit run)\s+((?:[\w.-]+\/)*[\w.-]+\.py)\b/g)) {
    const command = m[0];
    const isTestFile = /(^|\/)(test_[^/]*|[^/]*_test)\.py$/.test(m[1]);
    if (pathSet.has(m[1]) && !isTestFile && !readmeRunCommands.includes(command)) readmeRunCommands.push(command);
  }
  // "uvicorn main:app --reload", "gunicorn app:app": the module file must exist.
  for (const m of String(readme).matchAll(/\b(?:uvicorn|gunicorn)\s+([\w.]+):\w+[^\n`]*/g)) {
    const command = m[0].trim();
    const modulePath = `${m[1].replace(/\./g, "/")}.py`;
    if ((pathSet.has(modulePath) || pathSet.has(joinPath(dir, modulePath))) && !readmeRunCommands.includes(command)) readmeRunCommands.push(command);
  }

  // Flask apps started with `flask run` (FLASK_APP set in .flaskenv).
  const flaskenvPath = joinPath(dir, ".flaskenv");
  if (deps.includes("flask") && /^\s*FLASK_APP\s*=/m.test(files[flaskenvPath] || "")) {
    commands.push({ purpose: "run", command: "flask run", source: `${flaskenvPath} → FLASK_APP` });
  }
  // Streamlit apps are started with `streamlit run <file>`, not `python <file>`.
  if (deps.includes("streamlit")) {
    const appFile = ["streamlit_app.py", "app.py", "main.py", "Home.py"].map((f) => joinPath(dir, f)).find((p) => pathSet.has(p));
    if (appFile) commands.push({ purpose: "run", command: `streamlit run ${appFile.slice(dir ? dir.length + 1 : 0)}`, source: `${reqPath in files ? reqPath : pyprojectPath} → streamlit + ${appFile}` });
  }

  const managePath = joinPath(dir, "manage.py");
  if (pathSet.has(managePath)) {
    commands.push({ purpose: "run", command: "python manage.py runserver", source: managePath });
  }
  if (deps.includes("pytest") || pathSet.has(joinPath(dir, "pytest.ini")) || pathSet.has(joinPath(dir, "conftest.py"))) {
    commands.push({ purpose: "test", command: "pytest", source: hasReq ? reqPath : pyprojectPath });
  }

  // Entry points in this folder or one level below (e.g. bot/bot.py, web/app.py).
  const pyEntryNames = new Set(ENTRY_CANDIDATES.filter((f) => f.endsWith(".py")));
  const prefix = dir ? `${dir}/` : "";
  const entryPoints = [...pathSet]
    .filter((p) => p.startsWith(prefix) && depthOfPath(p.slice(prefix.length)) <= 1 && pyEntryNames.has(p.split("/").pop()))
    .filter((p) => !/(^|\/)(tests?|docs?|scripts)\//.test(p))
    .sort((a, b) => depthOfPath(a) - depthOfPath(b))
    .slice(0, 6);

  return {
    dir: dir || ".",
    kind: "python",
    name: dir || "(root)",
    frameworks: detectFrameworks(deps, PYTHON_FRAMEWORKS),
    dependencyCount: deps.length,
    possibleEntryPoints: entryPoints,
    readmeRunCommands: readmeRunCommands.slice(0, 4),
    commands: commands.map((c) => ({ ...c, cd: cdPrefix(dir) })),
    source: hasReq ? reqPath : hasPyproject ? pyprojectPath : pipfilePath,
  };
}

// Plain-language purpose for common files and folders (no AI needed).
const KNOWN_PURPOSES = {
  "readme.md": "Project documentation: start here",
  license: "License: the rules for reusing this code",
  "license.md": "License: the rules for reusing this code",
  ".gitignore": "Files Git should not track (secrets, build output, dependencies)",
  "requirements.txt": "Python dependencies (installed with pip)",
  "pyproject.toml": "Python project settings and dependencies",
  "package.json": "Node.js dependencies and scripts",
  "package-lock.json": "Exact versions of Node.js dependencies",
  ".env.example": "Example environment variables: copy to .env and fill in",
  ".env.template": "Example environment variables: copy to .env and fill in",
  ".env.sample": "Example environment variables: copy to .env and fill in",
  dockerfile: "Instructions to build a Docker image of the app",
  "docker-compose.yml": "Runs the app (and its services) with Docker Compose",
  makefile: "Shortcut commands (run with make <target>)",
  "vercel.json": "Deployment settings for Vercel",
  "netlify.toml": "Deployment settings for Netlify",
  procfile: "Start command for Heroku/Railway-style hosting",
  ".github": "GitHub settings, e.g. CI workflows",
  src: "Main source code",
  tests: "Automated tests",
  test: "Automated tests",
  docs: "Documentation",
  frontend: "Frontend (user interface) code",
  backend: "Backend (server/API) code",
  api: "API / serverless function code",
  public: "Static files served as-is (images, icons)",
  scripts: "Helper scripts",
};

function describeStructure(paths, dirs) {
  const top = new Map();
  for (const path of paths) {
    const first = path.split("/")[0];
    const isDir = path.includes("/");
    const entry = top.get(first) || { path: first, type: isDir ? "dir" : "file", files: 0 };
    entry.files += 1;
    top.set(first, entry);
  }
  for (const d of dirs) {
    const first = d.split("/")[0];
    if (!top.has(first)) top.set(first, { path: first, type: "dir", files: 0 });
  }
  return [...top.values()]
    // Tool config like .husky, .vale or .mailmap is noise for a newcomer unless we can explain it.
    .filter((entry) => !entry.path.startsWith(".") || KNOWN_PURPOSES[lower(entry.path)])
    .sort((a, b) => (a.type === b.type ? b.files - a.files : a.type === "dir" ? -1 : 1))
    .slice(0, 25)
    .map((entry) => ({ ...entry, knownPurpose: KNOWN_PURPOSES[lower(entry.path)] || "" }));
}

/**
 * @param {ReturnType<import("./github").fetchRepoSnapshot> extends Promise<infer T> ? T : never} snapshot
 */
function extractFacts(snapshot) {
  const { files: rawFiles = {}, paths = [], dirs = [], meta = {}, readme = "" } = snapshot;
  // Files arrive in download order, which changes between runs. Sort them (root first)
  // so the same repo always gives the same guide.
  const files = Object.fromEntries(
    Object.keys(rawFiles)
      .sort((a, b) => depthOfPath(a) - depthOfPath(b) || a.localeCompare(b))
      .map((key) => [key, rawFiles[key]])
  );
  const pathSet = new Set(paths);
  const projects = [];

  // Node projects (root and sub-folders, e.g. frontend/ + backend/)
  for (const path of Object.keys(files).filter((p) => p.split("/").pop() === "package.json")) {
    const project = extractNodeProject(path, files[path], pathSet);
    if (project) projects.push(project);
  }

  // Monorepo: packages listed in the root "workspaces" are installed by the root
  // install, so they don't get their own install steps.
  const rootNode = projects.find((p) => p.kind === "node" && p.dir === ".");
  const workspaceGlobs = (rootNode?.workspaces || []).map((g) => String(g).replace(/^\.\//, "").replace(/\/+$/, ""));
  const inWorkspace = (dir) =>
    workspaceGlobs.some((g) => (g.endsWith("/*") ? dirOf(dir) === g.slice(0, -2) : g.endsWith("/**") ? dir.startsWith(g.slice(0, -2)) : dir === g));
  for (const project of projects) {
    if (project !== rootNode && inWorkspace(project.dir)) project.workspaceMember = true;
  }

  // Python projects, one per folder that has a dependency file
  const pyDirs = new Set(
    Object.keys(files)
      .filter((p) => /(^|\/)(requirements\.txt|pyproject\.toml|pipfile)$/i.test(p))
      .map(dirOf)
  );
  for (const dir of pyDirs) {
    const project = extractPythonProject(dir, files, pathSet, readme);
    if (project) projects.push(project);
  }

  // Example apps, docs, test fixtures and playgrounds (e.g. flask/examples/*,
  // vite/playground/*) are not the project.
  const SIDE = /(^|\/)(examples?|samples?|demos?|docs?|tests?|__tests__|e2e|specs?|fixtures?|__fixtures__|playgrounds?|sandbox(?:es)?)(\/|$)/;
  if (projects.some((p) => !SIDE.test(p.dir === "." ? "" : p.dir))) {
    for (let i = projects.length - 1; i >= 0; i -= 1) if (SIDE.test(projects[i].dir)) projects.splice(i, 1);
  }

  const envVars = [];
  const envSources = [];
  for (const path of Object.keys(files)) {
    if (!ENV_EXAMPLE_NAMES.has(lower(path.split("/").pop()))) continue;
    envSources.push(path);
    for (const v of parseEnvExample(files[path])) {
      if (!envVars.some((e) => e.name === v.name)) envVars.push({ ...v, source: path });
    }
  }

  // No example file: fall back to a committed root .env (names only, values are dropped)
  // and to NAME= lines inside README code blocks.
  if (!envSources.length && files[".env"] !== undefined) {
    for (const v of parseEnvExample(files[".env"])) {
      if (!envVars.some((e) => e.name === v.name)) envVars.push({ name: v.name, hasDefault: v.hasDefault, source: ".env" });
    }
  }
  if (!envVars.length) {
    for (const block of String(readme).matchAll(/```[^\n]*\n([\s\S]*?)```/g)) {
      for (const m of block[1].matchAll(/^\s*(?:export\s+)?([A-Z][A-Z0-9_]{2,})=/gm)) {
        if (!envVars.some((e) => e.name === m[1])) envVars.push({ name: m[1], hasDefault: false, source: "README" });
      }
    }
  }

  const docker = {
    dockerfile: paths.find((p) => /(^|\/)dockerfile$/i.test(p)) || null,
    compose: paths.find((p) => /(^|\/)(docker-)?compose\.ya?ml$/i.test(p)) || null,
  };
  const dockerCommands = [];
  if (docker.compose) dockerCommands.push({ purpose: "run", command: "docker compose up --build", source: docker.compose, cd: [] });
  else if (docker.dockerfile && !dirOf(docker.dockerfile)) {
    dockerCommands.push({ purpose: "build", command: `docker build -t ${lower(snapshot.repo)} .`, source: docker.dockerfile, cd: [] });
    // Use the README's own `docker run` line, preferring the one for the image built above.
    const runs = [...String(readme).matchAll(/^\s*\$?\s*(docker run [^\n`]+?)\s*$/gm)].map((m) => m[1]);
    const run = runs.find((r) => r.endsWith(` ${lower(snapshot.repo)}`)) || runs[0];
    if (run) dockerCommands.push({ purpose: "run", command: run, source: "README", cd: [] });
  }

  const makefilePath = Object.keys(files).find((p) => lower(p) === "makefile");
  const makeTargets = makefilePath ? parseMakeTargets(files[makefilePath]) : [];

  const deploy = [];
  for (const [file, label] of [["vercel.json", "Vercel"], ["netlify.toml", "Netlify"], ["Procfile", "Heroku/Railway (Procfile)"]]) {
    if (pathSet.has(file)) deploy.push({ platform: label, source: file });
  }

  const tests = {
    hasTestFolder: dirs.some((d) => /(^|\/)(tests?|__tests__|spec)$/i.test(d)),
    testFiles: paths.filter((p) => /(^|\/)(test_[^/]+\.py|[^/]+_test\.py|[^/]+\.(test|spec)\.[jt]sx?)$/.test(p)).length,
  };
  const ci = paths.filter((p) => p.startsWith(".github/workflows/")).slice(0, 5);

  // CI helper scripts (.github/) don't make a link list a code project.
  const docsOnly = projects.length === 0 && !docker.dockerfile && !paths.some((p) => CODE_FILE.test(p) && !p.startsWith(".github/"));

  const missing = [];
  if (!readme.trim()) missing.push("No README file");
  else if (readme.trim().length < 300) missing.push("README is very short (under 300 characters)");
  if (!meta.license) missing.push("No license, so others can't legally reuse the code");
  if (projects.length === 0 && !docker.dockerfile && !docsOnly) missing.push("No dependency file found (package.json, requirements.txt, pyproject.toml…)");
  if (projects.some((p) => p.kind === "node") && projects.filter((p) => p.kind === "node").every((p) => !p.commands.some((c) => c.purpose === "run"))) {
    missing.push("package.json has no dev/start script, so the run command is unclear");
  }
  const readmeRunsPython = (p) => (p.readmeRunCommands || []).length > 0;
  if (projects.some((p) => p.kind === "python" && !p.commands.some((c) => c.purpose === "run") && !readmeRunsPython(p)) && !docker.dockerfile) {
    missing.push("No documented Python run command (entry point must be guessed)");
  }
  if (!envSources.length && paths.some((p) => /(^|\/)\.env$/.test(p) && !SIDE.test(p))) {
    missing.push("A .env file is committed to the repo (it may contain secrets) and there is no .env.example");
  }
  // Tests and CI only make sense for code.
  if (!docsOnly && !tests.hasTestFolder && tests.testFiles === 0) missing.push("No automated tests found");
  if (!docsOnly && !ci.length) missing.push("No CI workflow (.github/workflows)");

  // Skip the generic "JavaScript/TypeScript" label when GitHub already names the language.
  const languages = [...new Set(projects.map((p) => (p.kind === "node" ? "JavaScript/TypeScript" : "Python")))].filter(
    (l) => !(l === "JavaScript/TypeScript" && /^(java|type)script$/i.test(meta.language || ""))
  );
  const stack = [...new Set([...(meta.language ? [meta.language] : []), ...languages, ...projects.flatMap((p) => p.frameworks)])];

  return {
    repo: `${snapshot.owner}/${snapshot.repo}`,
    sha: snapshot.sha,
    description: meta.description || "",
    homepage: meta.homepage || "",
    license: meta.license || null,
    archived: Boolean(meta.archived),
    repoType: docsOnly ? "docs" : "code",
    stack,
    projects,
    dockerCommands,
    docker,
    makeTargets: makeTargets.length ? { source: makefilePath, targets: makeTargets } : null,
    envVars: envVars.slice(0, 40),
    envSources,
    deploy,
    tests,
    ci,
    structure: describeStructure(paths, dirs),
    fileCount: snapshot.totalFiles || paths.length,
    treeTruncated: Boolean(snapshot.treeTruncated),
    readmePath: snapshot.readmePath || null,
    missing,
  };
}

/** Every command the guide is allowed to show without a warning. */
function groundedCommands(facts, readme = "") {
  const fromFacts = [
    ...facts.projects.flatMap((p) => p.commands.flatMap((c) => [...c.cd, c.command])),
    ...facts.projects.flatMap((p) => p.readmeRunCommands || []),
    ...facts.dockerCommands.map((c) => c.command),
    ...(facts.makeTargets ? facts.makeTargets.targets.map((t) => `make ${t}`) : []),
    `git clone https://github.com/${facts.repo}.git`,
    `cd ${facts.repo.split("/")[1]}`,
  ];
  return { fromFacts: new Set(fromFacts.map(normalizeCommand)), readme: normalizeCommand(readme) };
}

const normalizeCommand = (s) => String(s || "").replace(/\s+/g, " ").trim().toLowerCase();

/** A command is verified if it came from config files or appears in the README. */
function isCommandGrounded(command, grounded) {
  const c = normalizeCommand(command);
  if (!c) return false;
  if (grounded.fromFacts.has(c)) return true;
  // "cd backend && npm run dev" is verified when each part is.
  const parts = c.split(/\s*&&\s*/);
  if (parts.length > 1 && parts.length <= 4 && parts.every((part) => isCommandGrounded(part, grounded))) return true;
  // "npm install --prefix backend" is the same as "cd backend" + "npm install".
  const prefixed = c.match(/^(npm|pnpm|yarn) (.+?) --prefix (\S+)$/);
  if (prefixed) {
    const [, pm, rest, dir] = prefixed;
    const cdDir = `cd ${dir.replace(/^\.\//, "").replace(/\/+$/, "")}`;
    if (grounded.fromFacts.has(cdDir) && grounded.fromFacts.has(`${pm} ${rest}`)) return true;
  }
  // Standard, harmless setup steps are always allowed:
  //   copying an env example file, activating a virtualenv.
  if (/^(cp|copy)\s+\S*\.env\S*\s+\S*\.env$/.test(c)) return true;
  if (/^(source \.?venv\/bin\/activate|\.?\.?\\?\.?venv\\scripts\\activate(\.ps1|\.bat)?|\.venv\\scripts\\activate)$/.test(c)) return true;
  return c.length >= 4 && grounded.readme.includes(c);
}

module.exports = {
  extractFacts,
  groundedCommands,
  isCommandGrounded,
  parseRequirements,
  parsePyprojectDeps,
  parseEnvExample,
  parseMakeTargets,
};
