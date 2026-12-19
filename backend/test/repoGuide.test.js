// Tests for Repo Guide. Everything runs offline: GitHub and the LLM are mocked.
const { test, describe } = require("node:test");
const assert = require("node:assert/strict");

const { parseRepoInput, fetchRepoSnapshot, selectKeyFiles } = require("../repoGuide/github");
const { extractFacts, parseEnvExample, parseRequirements, parsePyprojectDeps } = require("../repoGuide/facts");
const { validateGuide, parseJsonObject, explainRepo, buildFallbackGuide } = require("../repoGuide/llm");
const { generateRepoGuide } = require("../repoGuide");

// Tests pick providers explicitly; a key in a local .env must not change them.
delete process.env.GEMINI_API_KEY;

// A small monorepo: React frontend + Express backend + Python worker.
const SNAPSHOT = {
  owner: "octo",
  repo: "shop",
  sha: "abc123",
  meta: { description: "A demo shop", license: "MIT", htmlUrl: "https://github.com/octo/shop", stars: 3 },
  readme: "# Shop\n\nRun the worker with `python worker/main.py`.\n",
  readmePath: "README.md",
  paths: [
    "README.md",
    "frontend/package.json",
    "frontend/src/App.jsx",
    "backend/package.json",
    "backend/server.js",
    "backend/.env.example",
    "backend/yarn.lock",
    "worker/requirements.txt",
    "worker/main.py",
    "worker/tests/test_jobs.py",
    "docker-compose.yml",
  ],
  dirs: ["frontend", "frontend/src", "backend", "worker", "worker/tests"],
  files: {
    "frontend/package.json": JSON.stringify({ scripts: { dev: "vite", build: "vite build" }, dependencies: { react: "^19" }, devDependencies: { vite: "^7" } }),
    "backend/package.json": JSON.stringify({ scripts: { start: "node server.js", test: "node --test" }, dependencies: { express: "^5" } }),
    "backend/.env.example": "# Port\nPORT=5000\nSTRIPE_KEY=\nexport DB_URL=sk_live_should_never_be_returned\n",
    "backend/yarn.lock": "",
    "worker/requirements.txt": "fastapi==0.110\nlangchain>=0.2 # llm\n-r base.txt\npytest\n",
    "docker-compose.yml": "services: {}",
  },
};

describe("parseRepoInput", () => {
  test("accepts common GitHub URL formats", () => {
    for (const input of [
      "octo/shop",
      "https://github.com/octo/shop",
      "https://github.com/octo/shop.git",
      "https://www.github.com/octo/shop/tree/main/src?tab=readme",
      "git@github.com:octo/shop.git",
      "  github.com/octo/shop/  ",
    ]) {
      assert.deepEqual(parseRepoInput(input), { owner: "octo", repo: "shop" }, input);
    }
  });

  test("handles hostile long input fast (no regex backtracking)", () => {
    for (const evil of ["#".repeat(50000), "/".repeat(50000), "a/" + "/".repeat(50000) + "x", "octo/shop" + "/".repeat(200)]) {
      const started = Date.now();
      parseRepoInput(evil);
      assert.ok(Date.now() - started < 50, `took too long for ${evil.slice(0, 12)}…`);
    }
    assert.equal(parseRepoInput("#".repeat(50000)), null);
    assert.deepEqual(parseRepoInput("https://github.com/octo/shop" + "/".repeat(20)), { owner: "octo", repo: "shop" });
    assert.deepEqual(parseRepoInput("octo/shop#" + "#".repeat(100)), { owner: "octo", repo: "shop" });
  });

  test("rejects junk and path tricks", () => {
    for (const input of ["", "octo", "https://gitlab.com", "../../etc/passwd", "octo/sh op", "a/b/../../x"]) {
      const parsed = parseRepoInput(input);
      if (parsed) assert.ok(!parsed.repo.includes(".."), input);
    }
    assert.equal(parseRepoInput(""), null);
    assert.equal(parseRepoInput("octo"), null);
  });
});

describe("fact extraction", () => {
  test("env example: returns names only, never values", () => {
    const vars = parseEnvExample(SNAPSHOT.files["backend/.env.example"]);
    assert.deepEqual(vars.map((v) => v.name), ["PORT", "STRIPE_KEY", "DB_URL"]);
    assert.ok(!JSON.stringify(vars).includes("sk_live"));
  });

  test("requirements and pyproject parsing", () => {
    assert.deepEqual(parseRequirements("Django>=4\nrequests[socks]==2\n# c\n-e .\n"), ["django", "requests"]);
    assert.deepEqual(parsePyprojectDeps('[project]\ndependencies = ["fastapi>=0.1", "uvicorn[standard]"]\n').sort(), ["fastapi", "uvicorn"]);
  });

  test("monorepo: finds each project, its package manager and commands with sources", () => {
    const facts = extractFacts(SNAPSHOT);
    const byDir = Object.fromEntries(facts.projects.map((p) => [p.dir, p]));

    assert.deepEqual(Object.keys(byDir).sort(), ["backend", "frontend", "worker"]);
    assert.equal(byDir.backend.packageManager, "yarn");
    assert.ok(byDir.backend.commands.some((c) => c.command === "yarn start"));
    assert.ok(byDir.frontend.commands.some((c) => c.command === "npm run dev" && c.source.includes("scripts.dev")));
    assert.deepEqual(byDir.frontend.commands[0].cd, ["cd frontend"]);
    assert.deepEqual(byDir.worker.possibleEntryPoints, ["worker/main.py"]);
    assert.ok(byDir.worker.frameworks.includes("FastAPI"));
    assert.ok(facts.stack.includes("React") && facts.stack.includes("Express"));
    assert.equal(facts.dockerCommands[0].command, "docker compose up --build");
    assert.ok(facts.envVars.every((v) => v.source === "backend/.env.example"));
    assert.ok(facts.missing.some((m) => m.includes("CI")));
    assert.ok(!facts.missing.some((m) => m.includes("license")));
  });

  test("only small set of key files is selected, skipping node_modules", () => {
    const picked = selectKeyFiles(["package.json", "node_modules/x/package.json", "a/b/c/package.json", "api/requirements.txt"]);
    assert.deepEqual(picked, ["package.json", "api/requirements.txt"]);
  });
});

describe("LLM output validation (anti-hallucination)", () => {
  const facts = extractFacts(SNAPSHOT);
  const modelReply = {
    summary: "A demo shop with a React frontend, an Express API and a Python worker.",
    audience: "Full-stack learners",
    tech_stack: ["React", "Express", "FastAPI"],
    setup_steps: [
      { title: "Install backend", commands: ["cd backend", "yarn install"], source: "backend/package.json" },
      { title: "Start worker", commands: ["python worker/main.py"], source: "README" },
      { title: "Made-up step", commands: ["npm run seed-database"], source: "guess" },
    ],
    env_vars: [
      { name: "PORT", purpose: "API port" },
      { name: "OPENAI_API_KEY", purpose: "invented by the model" },
    ],
    structure: [
      { path: "frontend/", purpose: "React app" },
      { path: "infra", purpose: "does not exist" },
    ],
  };

  test("flags commands not found in config files or README", () => {
    const guide = validateGuide(modelReply, facts, SNAPSHOT.readme);
    const all = guide.setupSteps.flatMap((s) => s.commands);
    assert.equal(all.find((c) => c.command === "yarn install").verified, true);
    assert.equal(all.find((c) => c.command === "python worker/main.py").verified, true, "README command is grounded");
    assert.equal(all.find((c) => c.command === "npm run seed-database").verified, false);
  });

  test("drops invented env vars and keeps every real one", () => {
    const guide = validateGuide(modelReply, facts, SNAPSHOT.readme);
    const names = guide.envVars.map((v) => v.name);
    assert.ok(!names.includes("OPENAI_API_KEY"));
    assert.deepEqual(names.sort(), ["DB_URL", "PORT", "STRIPE_KEY"]);
  });

  test("drops folders that don't exist; 'missing' always comes from facts", () => {
    const guide = validateGuide({ ...modelReply, missing: ["fake"] }, facts, SNAPSHOT.readme);
    assert.deepEqual(guide.structure.map((s) => s.path), ["frontend"]);
    assert.deepEqual(guide.missing, facts.missing);
  });

  test("rejects replies without a summary", () => {
    assert.equal(validateGuide({ setup_steps: [{ title: "x", commands: [] }] }, facts, ""), null);
    assert.equal(validateGuide(null, facts, ""), null);
  });

  test("keeps the AI explanation but uses verified steps when the model gives none", () => {
    const guide = validateGuide({ summary: "A shop.", setup_steps: [] }, facts, "");
    assert.equal(guide.summary, "A shop.");
    assert.ok(guide.setupSteps.length > 0);
    assert.ok(guide.setupSteps.flatMap((s) => s.commands).every((c) => c.verified));
  });

  test("parses JSON wrapped in code fences, chatter and <think> blocks", () => {
    assert.deepEqual(parseJsonObject('Sure!\n```json\n{"a": 1}\n```'), { a: 1 });
    assert.deepEqual(parseJsonObject('<think>maybe {"b": 2}?</think>\n{"a": 1}'), { a: 1 });
    assert.equal(parseJsonObject("no json here"), null);
  });
});

describe("committed .env warning", () => {
  const snap = (paths) => ({
    owner: "o", repo: "r", sha: "s",
    meta: { description: "", license: "MIT", htmlUrl: "", stars: 0 },
    readme: "# R\n" + "x".repeat(400),
    readmePath: "README.md",
    paths: ["README.md", "package.json", ...paths],
    dirs: [],
    files: { "package.json": JSON.stringify({ scripts: { dev: "vite" } }) },
  });
  const warned = (paths) => extractFacts(snap(paths)).missing.some((m) => m.includes(".env file is committed"));

  test("test and playground .env files (like vite's) are not flagged", () => {
    assert.equal(warned(["playground/env/.env", "packages/vite/src/node/__tests__/env/.env", "e2e/app/.env"]), false);
  });

  test("a real committed .env is still flagged", () => {
    assert.equal(warned([".env"]), true);
    assert.equal(warned(["server/.env"]), true);
  });
});

describe("commands written in other common forms", () => {
  const { groundedCommands, isCommandGrounded } = require("../repoGuide/facts");
  const facts = {
    repo: "octo/app",
    projects: [
      { commands: [{ cd: [], command: "npm install" }, { cd: [], command: "npm run dev" }] },
      { commands: [{ cd: ["cd backend"], command: "npm install" }, { cd: ["cd backend"], command: "npm run dev" }] },
    ],
    dockerCommands: [],
    makeTargets: null,
  };
  const g = groundedCommands(facts, "");

  test("cd folder && command is verified when both parts are", () => {
    assert.equal(isCommandGrounded("cd backend && npm run dev", g), true);
    assert.equal(isCommandGrounded("cd backend && rm -rf /", g), false);
    assert.equal(isCommandGrounded("cd nowhere && npm run dev", g), false);
  });

  test("npm --prefix folder is the same as cd folder + command", () => {
    assert.equal(isCommandGrounded("npm install --prefix backend", g), true);
    assert.equal(isCommandGrounded("npm install --prefix ./backend/", g), true);
    assert.equal(isCommandGrounded("npm install --prefix secret", g), false);
  });
});

describe("run step is not repeated", () => {
  test("no extra Run step when the model already starts a project with cd && run", () => {
    const facts = extractFacts(SNAPSHOT);
    const run = buildFallbackGuide(facts).setupSteps.find((s) => s.title.startsWith("Run "));
    const runCmd = run.commands.filter((c) => !/^cd /.test(c.command)).map((c) => c.command)[0];
    const cd = run.commands.find((c) => /^cd /.test(c.command));
    const command = cd ? `${cd.command} && ${runCmd}` : runCmd;
    const guide = validateGuide({ summary: "A shop.", setup_steps: [{ title: "Start it", source: "README", commands: [command] }] }, facts, SNAPSHOT.readme);
    assert.equal(guide.checks.runAdded, false);
    assert.equal(guide.setupSteps.filter((s) => s.title.startsWith("Run ")).length, 0);
  });
});

describe("install alternatives", () => {
  const { collapseInstallAlternatives } = require("../repoGuide/llm");
  const cmds = (...list) => list.map((command) => ({ command, verified: true }));

  test("npm / yarn / pnpm / bun in one step become one command plus a note", () => {
    const step = { title: "Install", note: "", commands: cmds("npm install", "yarn install", "pnpm install", "bun install") };
    assert.equal(collapseInstallAlternatives(step, ["pnpm"]), 3);
    assert.deepEqual(step.commands.map((c) => c.command), ["pnpm install"]);
    assert.match(step.note, /Other ways: npm install · yarn install · bun install/);
  });

  test("tool installers (brew, winget, curl | sh) collapse too, keeping the first", () => {
    const step = { title: "Install the CLI", note: "Needs the CLI.", commands: cmds("brew install foo", "winget install foo", "curl -fsSL https://x.sh | sh") };
    collapseInstallAlternatives(step, []);
    assert.deepEqual(step.commands.map((c) => c.command), ["brew install foo"]);
    assert.match(step.note, /^Needs the CLI\. Other ways: winget install foo · curl/);
  });

  test("npm run dev / yarn dev / pnpm dev / bun dev (Next.js READMEs) become one command", () => {
    const step = { title: "Start", note: "", commands: cmds("npm run dev", "yarn dev", "pnpm dev", "bun dev") };
    assert.equal(collapseInstallAlternatives(step, ["npm"]), 3);
    assert.deepEqual(step.commands.map((c) => c.command), ["npm run dev"]);
    assert.match(step.note, /Other ways: yarn dev · pnpm dev · bun dev/);
  });

  test("different scripts in a row are kept (build then start)", () => {
    const step = { title: "Run", note: "", commands: cmds("npm install", "npm run build", "npm start") };
    assert.equal(collapseInstallAlternatives(step, ["npm"]), 0);
    assert.equal(step.commands.length, 3);
  });

  test("a real sequence is left alone", () => {
    const step = { title: "Set up", note: "", commands: cmds("pip install -r requirements.txt", "python manage.py migrate", "python manage.py runserver") };
    assert.equal(collapseInstallAlternatives(step, []), 0);
    assert.equal(step.commands.length, 3);
  });

  test("validateGuide applies it and counts it", () => {
    const facts = extractFacts(SNAPSHOT);
    const guide = validateGuide(
      { summary: "A shop.", setup_steps: [{ title: "Install", source: "README", commands: ["npm install", "yarn install", "pnpm install"] }] },
      facts,
      SNAPSHOT.readme
    );
    const install = guide.setupSteps.find((s) => s.title === "Install");
    assert.equal(install.commands.filter((c) => !c.comment).length, 1);
    assert.equal(guide.checks.alternativesMoved, 2);
  });
});

describe("explainRepo", () => {
  test("tries Gemini (free tier) first, then OpenRouter when Gemini is rate limited", async () => {
    const facts = extractFacts(SNAPSHOT);
    const calls = [];
    const http = {
      post: async (url, body) => {
        calls.push({ url, body });
        if (url.includes("generativelanguage")) {
          throw Object.assign(new Error("429"), { response: { status: 429, data: { error: { message: "quota" } } } });
        }
        return { data: { model: body.model, choices: [{ message: { content: JSON.stringify({ summary: "A shop." }) } }] } };
      },
    };
    const out = await explainRepo(facts, SNAPSHOT.readme, { geminiApiKey: "g", geminiModel: "gemini-x", apiKey: "k", model: "or-model", http });
    assert.equal(calls.length, 2);
    assert.match(calls[0].url, /generativelanguage\.googleapis\.com\/v1beta\/openai\/chat\/completions$/);
    assert.equal(calls[0].body.model, "gemini-x");
    assert.equal(calls[0].body.reasoning, undefined, "OpenRouter-only fields are not sent to Gemini");
    assert.equal(calls[0].body.response_format, undefined);
    assert.equal(calls[1].body.model, "or-model");
    assert.equal(out.source, "ai");
  });

  test("Gemini alone works without any OpenRouter key", async () => {
    const facts = extractFacts(SNAPSHOT);
    const http = { post: async (_u, body) => ({ data: { model: body.model, choices: [{ message: { content: "```json\n" + JSON.stringify({ summary: "A shop." }) + "\n```" } }] } }) };
    const out = await explainRepo(facts, SNAPSHOT.readme, { geminiApiKey: "g", apiKey: "", http });
    assert.equal(out.source, "ai");
    assert.equal(out.model, "gemini-3.1-flash-lite");
  });

  test("a slow Gemini still leaves time for the backup", async () => {
    const facts = extractFacts(SNAPSHOT);
    const budgets = [];
    const http = {
      post: async (url, body, opts) => {
        budgets.push(opts.timeout);
        if (url.includes("generativelanguage")) throw Object.assign(new Error("canceled"), { code: "ERR_CANCELED" });
        return { data: { choices: [{ message: { content: JSON.stringify({ summary: "A shop." }) } }] } };
      },
    };
    const out = await explainRepo(facts, SNAPSHOT.readme, { geminiApiKey: "g", apiKey: "k", http, deadline: Date.now() + 48000 });
    assert.ok(budgets[0] <= 25000, `first budget ${budgets[0]}`);
    assert.equal(out.source, "ai");
  });

  test("second attempt switches to the fallback model with minimal thinking", async () => {
    const facts = extractFacts(SNAPSHOT);
    const bodies = [];
    const http = {
      post: async (_url, body) => {
        bodies.push(body);
        if (bodies.length === 1) return { data: { choices: [{ finish_reason: "length", message: { content: "" } }] } };
        return { data: { model: body.model, choices: [{ message: { content: JSON.stringify({ summary: "A shop." }) } }] } };
      },
    };
    const out = await explainRepo(facts, SNAPSHOT.readme, { apiKey: "k", http, model: "thinker:free", fallbackModel: "other:free" });
    assert.deepEqual(bodies.map((b) => b.model), ["thinker:free", "other:free"]);
    assert.equal(bodies[0].reasoning.effort, "minimal");
    assert.equal(out.source, "ai");
    assert.equal(out.model, "other:free");
  });

  const facts = extractFacts(SNAPSHOT);

  test("without an API key it returns a facts-only guide", async () => {
    const out = await explainRepo(facts, SNAPSHOT.readme, { apiKey: "" });
    assert.equal(out.source, "facts-only");
    assert.ok(out.guide.setupSteps[0].commands[0].command.startsWith("git clone https://github.com/octo/shop"));
  });

  test("uses the model reply when it is valid", async () => {
    const http = {
      post: async () => ({
        data: {
          model: "test/model",
          choices: [{ message: { content: JSON.stringify({ summary: "Shop.", setup_steps: [{ title: "Run", commands: ["docker compose up --build"], source: "docker-compose.yml" }] }) } }],
        },
      }),
    };
    const out = await explainRepo(facts, SNAPSHOT.readme, { apiKey: "k", http });
    assert.equal(out.source, "ai");
    assert.equal(out.guide.setupSteps[0].commands[0].verified, true);
  });

  test("falls back to facts when the model keeps failing", async () => {
    let calls = 0;
    const http = { post: async () => { calls += 1; return { data: { choices: [{ message: { content: "not json" } }] } }; } };
    const out = await explainRepo(facts, SNAPSHOT.readme, { apiKey: "k", http });
    assert.equal(calls, 2, "retries once");
    assert.equal(out.source, "facts-only");
    assert.ok(out.warning);
  });

  test("fallback guide never contains unverified commands", () => {
    const guide = buildFallbackGuide(facts);
    assert.ok(guide.setupSteps.flatMap((s) => s.commands).every((c) => c.verified));
  });
});

const makeGithub = (calls) => ({
  get: async (url) => {
    calls.push(url);
    if (url === "/repos/octo/shop") return { data: { full_name: "octo/shop", default_branch: "main", description: "A demo shop", html_url: "https://github.com/octo/shop", license: { spdx_id: "MIT" } } };
    if (url === "/repos/octo/shop/commits/main") return { data: { sha: "abc123" } };
    if (url.startsWith("/repos/octo/shop/git/trees/abc123")) return { data: { tree: SNAPSHOT.paths.map((path) => ({ path, type: "blob" })).concat(SNAPSHOT.dirs.map((path) => ({ path, type: "tree" }))) } };
    if (url === "/repos/octo/shop/readme") return { data: SNAPSHOT.readme };
    throw Object.assign(new Error("unexpected " + url), { response: { status: 404 } });
  },
});
const rawClient = {
  get: async (url) => {
    const path = decodeURIComponent(url.split("/abc123/")[1]);
    return { data: SNAPSHOT.files[path] ?? "" };
  },
};


describe("fetchRepoSnapshot + generateRepoGuide", () => {
  test("uses only 4 REST API calls; file contents come from raw.githubusercontent.com", async () => {
    const calls = [];
    const snapshot = await fetchRepoSnapshot({ owner: "octo", repo: "shop" }, makeGithub(calls), { rawClient });
    assert.equal(calls.length, 4);
    assert.equal(snapshot.sha, "abc123");
    assert.ok(snapshot.files["worker/requirements.txt"].includes("fastapi"));
  });

  test("caches AI guides by commit SHA", async () => {
    let explains = 0;
    const explain = async (facts) => { explains += 1; return { guide: buildFallbackGuide(facts), source: "ai", model: "m" }; };
    const first = await generateRepoGuide("https://github.com/octo/shop", { githubClient: makeGithub([]), rawClient, explain });
    const second = await generateRepoGuide("octo/shop", { githubClient: makeGithub([]), rawClient, explain });
    assert.equal(first.cached, false);
    assert.equal(second.cached, true);
    assert.equal(explains, 1);
  });

  test("maps GitHub errors to friendly messages", async () => {
    const notFound = { get: async () => { throw Object.assign(new Error("x"), { response: { status: 404 } }); } };
    await assert.rejects(generateRepoGuide("octo/missing", { githubClient: notFound, rawClient }), { status: 404 });
    await assert.rejects(generateRepoGuide("not a repo", { githubClient: notFound, rawClient }), { status: 400 });
  });
});

describe("facts-only guide quality", () => {
  test("uses README run commands, skips test files, adds venv activation and file purposes", () => {
    const snap = {
      ...SNAPSHOT,
      readme: "Start with `python worker/main.py`. Tests: `python worker/test_jobs.py`",
      paths: [...SNAPSHOT.paths, "worker/test_jobs.py"],
    };
    const facts = extractFacts(snap);
    const worker = facts.projects.find((p) => p.dir === "worker");
    assert.deepEqual(worker.readmeRunCommands, ["python worker/main.py"]);
    assert.ok(!facts.missing.some((m) => m.includes("Python run command")));

    const guide = buildFallbackGuide(facts);
    const commands = guide.setupSteps.flatMap((s) => s.commands.map((c) => c.command));
    assert.ok(commands.includes(".venv\\Scripts\\activate"));
    assert.ok(commands.includes("python worker/main.py"));
    assert.ok(!commands.includes("python worker/test_jobs.py"));
    assert.equal(guide.structure.find((s) => s.path === "README.md").purpose, "Project documentation: start here");
  });
});

describe("model output clean-up", () => {
  const facts = extractFacts(SNAPSHOT);
  test("'# comment' lines become labels, never unverified commands", () => {
    const guide = validateGuide({ summary: "Shop.", setup_steps: [{ title: "Env", commands: ["# Windows", "copy .env.example .env", "# Then edit .env"] }] }, facts, "");
    const cmds = guide.setupSteps.find((s) => s.title === "Env").commands;
    assert.deepEqual(cmds.filter((c) => c.comment).map((c) => c.command), ["Windows", "Then edit .env"]);
    assert.ok(cmds.every((c) => c.verified));
  });

  test("internal prompt words like FACTS never reach the user", () => {
    const guide = validateGuide({
      summary: "Shop app.",
      setup_steps: [{ title: "Install", commands: ["yarn install"], note: "Command from FACTS.commands (venv) and README." }],
      first_contribution: ["Add CI (missing per FACTS.missing) to run tests."],
    }, facts, "");
    const text = JSON.stringify(guide);
    assert.ok(!/FACTS/.test(text), text);
    assert.equal(guide.firstContribution[0], "Add CI to run tests.");
  });
});

describe("speed and limits", () => {
  const facts = extractFacts(SNAPSHOT);

  test("adds the clone step when the model forgets it", () => {
    const guide = validateGuide({ summary: "Shop.", setup_steps: [{ title: "Install", commands: ["npm install"] }] }, facts, "");
    assert.equal(guide.setupSteps[0].title, "Clone the repository");
    assert.match(guide.setupSteps[0].commands[0].command, /^git clone https:\/\/github.com\/octo\/shop\.git$/);
    assert.equal(guide.setupSteps[1].title, "Install");
  });

  test("does not add a second clone step", () => {
    const guide = validateGuide({ summary: "Shop.", setup_steps: [{ title: "Get code", commands: ["git clone https://github.com/octo/shop.git"] }] }, facts, "");
    assert.equal(guide.setupSteps.filter((s) => s.commands.some((c) => c.command.startsWith("git clone"))).length, 1);
  });

  test("skips the AI when there is no time left, instead of timing out", async () => {
    let called = false;
    const http = { post: async () => { called = true; return {}; } };
    const out = await explainRepo(facts, "", { apiKey: "k", http, deadline: Date.now() + 5000 });
    assert.equal(called, false);
    assert.equal(out.source, "facts-only");
    assert.match(out.warning, /too long/);
  });

  test("gives each AI attempt only the time that is left", async () => {
    const timeouts = [];
    const http = { post: async (_u, _b, opts) => { timeouts.push(opts.timeout); throw Object.assign(new Error("slow"), { code: "ECONNABORTED" }); } };
    const out = await explainRepo(facts, "", { apiKey: "k", http, deadline: Date.now() + 30000 });
    assert.equal(timeouts.length, 1, "no second attempt after a timeout");
    assert.ok(timeouts[0] <= 28000, `timeout ${timeouts[0]}`);
    assert.equal(out.source, "facts-only");
  });

  test("facts mode returns quickly without calling the AI", async () => {
    let explains = 0;
    const explain = async () => { explains += 1; return {}; };
    const memory = new Map();
    const cache = { cacheGet: async (k) => memory.get(k) || null, cacheSet: async (k, v) => memory.set(k, v) };
    const { result, cached } = await generateRepoGuide("octo/shop", { githubClient: makeGithub([]), rawClient, explain, cache, factsOnly: true });
    assert.equal(explains, 0);
    assert.equal(cached, false);
    assert.equal(result.generatedBy, "facts-only");
    assert.ok(![...memory.keys()].some((k) => k.includes("@")), "facts previews are not cached as finished guides");
  });

  test("the AI request reuses what the preview downloaded (GitHub is read once)", async () => {
    const memory = new Map();
    const cache = { cacheGet: async (k) => memory.get(k) || null, cacheSet: async (k, v) => memory.set(k, v) };
    const calls = [];
    const explain = async (facts) => ({ guide: buildFallbackGuide(facts), source: "ai", model: "m" });
    await generateRepoGuide("octo/shop", { githubClient: makeGithub(calls), rawClient, explain, cache, factsOnly: true });
    const before = calls.length;
    const { result } = await generateRepoGuide("octo/shop", { githubClient: makeGithub(calls), rawClient, explain, cache });
    assert.equal(calls.length, before, "no second GitHub download");
    assert.equal(result.generatedBy, "ai");
    assert.equal(result.sha, "abc123");
  });

  test("an old preview is not reused", async () => {
    const memory = new Map([["prep:octo/shop", { at: Date.now() - 11 * 60 * 1000, info: {}, facts: {} }]]);
    const cache = { cacheGet: async (k) => memory.get(k) || null, cacheSet: async (k, v) => memory.set(k, v) };
    const calls = [];
    const explain = async (facts) => ({ guide: buildFallbackGuide(facts), source: "ai", model: "m" });
    const { result } = await generateRepoGuide("octo/shop", { githubClient: makeGithub(calls), rawClient, explain, cache });
    assert.ok(calls.length > 0);
    assert.equal(result.repo, "octo/shop");
  });

  test("asks reasoning models to think briefly and leave room for the answer", async () => {
    let body;
    const http = { post: async (_u, b) => { body = b; return { data: { choices: [{ message: { content: JSON.stringify({ summary: "S." }) } }] } }; } };
    await explainRepo(facts, "", { apiKey: "k", http, deadline: Date.now() + 50000 });
    assert.equal(body.reasoning.effort, "minimal");
    assert.ok(body.max_tokens >= 5000);
  });
});

describe("store (memory fallback, no MongoDB)", () => {
  const store = require("../repoGuide/store");

  test("counts usage per user per day", async () => {
    store._resetMemory();
    assert.equal(await store.getUsage("u1"), 0);
    assert.equal(await store.addUsage("u1"), 1);
    assert.equal(await store.addUsage("u1"), 2);
    assert.equal(await store.getUsage("u2"), 0);
  });

  test("caches values", async () => {
    store._resetMemory();
    assert.equal(await store.cacheGet("a@1"), null);
    await store.cacheSet("a@1", { ok: true });
    assert.deepEqual(await store.cacheGet("a@1"), { ok: true });
  });
});

describe("real-world repo shapes", () => {

  test("a big root package.json is read whole (monorepo main app is not lost)", async () => {
    const scripts = { dev: "next dev", start: "next start" };
    for (let i = 0; i < 900; i += 1) scripts[`task:${i}`] = `node scripts/task-${i}.js --with-a-long-argument`;
    const bigPkg = JSON.stringify({ name: "omni", scripts }, null, 2);
    assert.ok(bigPkg.length > 40 * 1024);
    const repoMeta = { full_name: "o/omni", default_branch: "main", description: "x", html_url: "h", license: { spdx_id: "MIT" }, language: "TypeScript" };
    const paths = ["package.json", "packages/plugin/package.json", ".husky/pre-commit", ".mailmap", ".env.example", "src/index.ts"];
    const github = { get: async (url) => {
      if (url === "/repos/o/omni") return { data: repoMeta };
      if (url.endsWith("/commits/main")) return { data: { sha: "s1" } };
      if (url.includes("/git/trees/")) return { data: { tree: paths.map((path) => ({ path, type: "blob" })).concat([{ path: ".husky", type: "tree" }, { path: "src", type: "tree" }, { path: "packages", type: "tree" }]) } };
      if (url.endsWith("/readme")) return { data: "# Omni\n" + "x".repeat(400) };
      throw Object.assign(new Error("404"), { response: { status: 404 } });
    } };
    const files = { "package.json": bigPkg, "packages/plugin/package.json": JSON.stringify({ name: "plugin", scripts: { build: "tsc" } }), ".env.example": "PORT=3000" };
    // Answer slowest-first, so download order differs from path order.
    const raw = { get: async (url) => {
      const path = decodeURIComponent(url.split("/s1/")[1]);
      await new Promise((r) => setTimeout(r, path === "package.json" ? 20 : 1));
      return { data: files[path] ?? "" };
    } };
    const snapshot = await fetchRepoSnapshot({ owner: "o", repo: "omni" }, github, { rawClient: raw });
    const facts = extractFacts(snapshot);
    assert.equal(facts.projects[0].dir, ".", "root project comes first");
    assert.ok(facts.projects[0].commands.some((c) => c.purpose === "run"), "root dev script found");
    assert.ok(!facts.missing.some((m) => /no dev\/start/.test(m)));
    assert.ok(!facts.structure.some((s) => s.path === ".husky" || s.path === ".mailmap"), "unexplained dotfiles hidden");
    assert.ok(facts.structure.some((s) => s.path === ".env.example"), "explained dotfiles kept");
    assert.deepEqual(facts.stack.filter((s) => /script/i.test(s)), ["TypeScript"], "no duplicate language label");
  });

  test("a docs-only repo gets no install/tests/CI complaints", () => {
    const facts = extractFacts({
      owner: "a", repo: "roadmap", sha: "x", meta: { description: "Roadmap links" }, readme: "# Roadmap\n" + "link ".repeat(100),
      readmePath: "README.md", files: {}, paths: ["README.md", "images/a.png", "skill-based/devops.md"], dirs: ["images", "skill-based"],
    });
    assert.equal(facts.repoType, "docs");
    assert.ok(!facts.missing.some((m) => /dependency|tests|CI/.test(m)), facts.missing.join(" | "));
    assert.ok(facts.missing.some((m) => /license/i.test(m)), "license is still flagged");
    const guide = buildFallbackGuide(facts);
    assert.equal(guide.setupSteps[1].title, "Read it");
    assert.match(guide.setupSteps[1].note, /Nothing to install/);
  });

  test("a code repo without tests is still flagged", () => {
    const facts = extractFacts({ owner: "a", repo: "b", sha: "x", meta: {}, readme: "", files: {}, paths: ["index.html", "app.js"], dirs: [] });
    assert.equal(facts.repoType, "code");
    assert.ok(facts.missing.some((m) => /tests/.test(m)));
  });

  test("does not retry when the AI rate limit is hit", async () => {
    let calls = 0;
    const http = { post: async () => { calls += 1; throw Object.assign(new Error("429"), { response: { status: 429, data: {} } }); } };
    const out = await explainRepo(extractFacts(SNAPSHOT), "", { apiKey: "k", http, deadline: Date.now() + 50000 });
    assert.equal(calls, 1);
    assert.equal(out.source, "facts-only");
    assert.match(out.warning, /limit/);
  });
});

describe("big repos", () => {
  test("root files survive a huge A-Z sorted tree", async () => {
    const tree = [{ path: ".cbmignore", type: "blob" }];
    for (let i = 0; i < 30000; i += 1) tree.push({ path: `docs/page-${String(i).padStart(5, "0")}.md`, type: "blob" });
    tree.push({ path: "package.json", type: "blob" }, { path: "docs", type: "tree" });
    const github = { get: async (url) => {
      if (url === "/repos/o/big") return { data: { full_name: "o/big", default_branch: "main", html_url: "h", language: "TypeScript" } };
      if (url.endsWith("/commits/main")) return { data: { sha: "s" } };
      if (url.includes("/git/trees/")) return { data: { tree } };
      throw Object.assign(new Error("404"), { response: { status: 404 } });
    } };
    const raw = { get: async (url) => ({ data: url.endsWith("/package.json") ? JSON.stringify({ scripts: { dev: "vite" } }) : "" }) };
    const snapshot = await fetchRepoSnapshot({ owner: "o", repo: "big" }, github, { rawClient: raw });
    const facts = extractFacts(snapshot);
    assert.equal(facts.fileCount, 30002);
    assert.ok(facts.projects.some((p) => p.dir === "." && p.commands.some((c) => c.command === "npm run dev")));
  });

  test("workspace packages don't get their own install steps", () => {
    const facts = extractFacts({
      owner: "o", repo: "mono", sha: "s", meta: {}, readme: "",
      files: {
        "package.json": JSON.stringify({ workspaces: ["packages/*", "server"], scripts: { dev: "turbo dev" } }),
        "packages/ui/package.json": JSON.stringify({ name: "ui" }),
        "server/package.json": JSON.stringify({ name: "server" }),
        "plugin/package.json": JSON.stringify({ name: "plugin", scripts: { build: "tsc" } }),
      },
      paths: ["package.json", "packages/ui/package.json", "server/package.json", "plugin/package.json"], dirs: [],
    });
    const titles = buildFallbackGuide(facts).setupSteps.map((s) => s.title);
    assert.ok(titles.includes("Install the project (Node.js)"));
    assert.ok(titles.includes("Install plugin/ (Node.js)"), "non-workspace package kept");
    assert.ok(!titles.some((t) => /packages\/ui|server\//.test(t)), titles.join(" | "));
    assert.match(buildFallbackGuide(facts).setupSteps[1].note, /Monorepo/);
  });
});

describe("use the app vs build from source", () => {
  const { installsThisApp, splitUseAndBuild } = require("../repoGuide/llm");
  const cmds = (...list) => list.map((command) => ({ command, verified: true }));
  const facts = {
    repo: "beeradmoore/dlss-swapper",
    structure: [{ path: "src", type: "dir" }, { path: "DLSS Swapper.sln", type: "file" }],
  };
  const clone = () => ({ title: "Clone the repository", source: "GitHub", note: "", commands: cmds("git clone https://github.com/beeradmoore/dlss-swapper.git", "cd dlss-swapper") });
  const winget = () => ({ title: "Install via Winget", source: "README", note: "You can also download it from Releases.", commands: cmds("winget install --id=beeradmoore.dlss-swapper -e") });

  test("only the repo's own app counts, not a dependency", () => {
    assert.equal(installsThisApp("winget install --id=beeradmoore.dlss-swapper -e", facts.repo), true);
    assert.equal(installsThisApp("brew install --cask dlss-swapper", facts.repo), true);
    assert.equal(installsThisApp("brew install ffmpeg", "kkroening/ffmpeg-python"), false);
    assert.equal(installsThisApp("npm install dlss-swapper", facts.repo), false);
    assert.equal(installsThisApp("brew install jq", "jqlang/jq"), false, "names under 3 letters are too short to match safely");
  });

  test("clone then winget becomes: use it first, then build from source with a build hint", () => {
    const steps = [clone(), winget()];
    assert.equal(splitUseAndBuild(steps, facts), true);
    assert.deepEqual(steps.map((s) => s.title), [
      "Just want to use it? Install via Winget",
      "Want to change the code? Build from source: clone the repository",
      "Build it",
    ]);
    assert.match(steps[0].note, /^Nothing to clone or build for this\. You can also download/);
    assert.match(steps[2].note, /Open DLSS Swapper\.sln in Visual Studio/);
    assert.equal(steps[2].commands.length, 0, "no invented build command");
  });

  test("real build steps from the model are kept, and no Build it step is added", () => {
    const build = { title: "Build", source: "README", note: "", commands: cmds("dotnet build") };
    const steps = [clone(), build, winget()];
    splitUseAndBuild(steps, facts);
    assert.deepEqual(steps.map((s) => s.title.split("?")[0]), ["Just want to use it", "Want to change the code", "Build"]);
  });

  test("repos without an app installer are left alone", () => {
    const steps = [clone(), { title: "Install", source: "package.json", note: "", commands: cmds("npm install") }];
    assert.equal(splitUseAndBuild(steps, facts), false);
    assert.equal(steps[0].title, "Clone the repository");
  });

  test("validateGuide splits the DLSS Swapper answer and reports it", () => {
    const fullFacts = { ...facts, envVars: [], projects: [], missing: [], dockerCommands: [], makeTargets: null };
    const guide = validateGuide(
      { summary: "A Windows tool.", setup_steps: [{ title: "Install via Winget", source: "README", commands: ["winget install --id=beeradmoore.dlss-swapper -e"] }] },
      fullFacts,
      "Install with: winget install --id=beeradmoore.dlss-swapper -e"
    );
    assert.equal(guide.checks.useAndBuildSplit, true);
    assert.equal(guide.checks.cloneAdded, true);
    assert.match(guide.setupSteps[0].title, /^Just want to use it\?/);
    assert.match(guide.setupSteps[1].title, /Build from source/);
    assert.equal(guide.setupSteps[2].title, "Build it");
  });
});
