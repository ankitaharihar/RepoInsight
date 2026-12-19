// Tests for the rules found by the Repo Guide evals (npm run eval) and for the
// eval scoring itself. Each fact-extraction test names the real repo that showed the bug.
const { describe, test } = require("node:test");
const assert = require("node:assert/strict");
const { extractFacts } = require("../repoGuide/facts");
const { selectKeyFiles } = require("../repoGuide/github");
const { validateGuide, buildFallbackGuide } = require("../repoGuide/llm");
const { scoreCase, summarize } = require("../evals/score");

// Tests pick providers explicitly; a key in a local .env must not change them.
delete process.env.GEMINI_API_KEY;

const snap = ({ paths = [], files = {}, readme = "# Project\n" + "text ".repeat(80), meta = { license: "MIT" }, repo = "r" }) => ({
  owner: "o",
  repo,
  sha: "s",
  meta,
  readme,
  readmePath: "README.md",
  files,
  paths: [...new Set([...paths, ...Object.keys(files)])],
  dirs: [...new Set([...paths, ...Object.keys(files)].filter((p) => p.includes("/")).map((p) => p.slice(0, p.lastIndexOf("/"))))],
});
const commandsOf = (facts) => buildFallbackGuide(facts).setupSteps.flatMap((s) => s.commands.map((c) => c.command));

describe("fact rules found by the evals", () => {
  test("bun.lock (text lockfile) means bun, not npm (fastapi/full-stack-fastapi-template)", () => {
    const facts = extractFacts(snap({ paths: ["bun.lock"], files: { "package.json": JSON.stringify({ scripts: { dev: "vite" } }) } }));
    assert.ok(commandsOf(facts).includes("bun install"));
    assert.ok(!commandsOf(facts).includes("npm install"));
  });

  test("Flask app with FLASK_APP in .flaskenv runs with `flask run` (miguelgrinberg/microblog)", () => {
    const facts = extractFacts(snap({ files: { "requirements.txt": "flask\n", ".flaskenv": "FLASK_APP=microblog.py\n" } }));
    assert.ok(commandsOf(facts).includes("flask run"));
  });

  test("Streamlit app file runs with `streamlit run` (streamlit/demo-uber-nyc-pickups)", () => {
    const facts = extractFacts(snap({ paths: ["streamlit_app.py"], files: { "requirements.txt": "streamlit\npandas\n" } }));
    assert.ok(commandsOf(facts).includes("streamlit run streamlit_app.py"));
  });

  test("README `streamlit run` and `uvicorn` commands are used when the file exists (streamlit/llm-examples)", () => {
    const readme = "## Run\n```\nstreamlit run Chatbot.py\nuvicorn api.main:app --reload\nstreamlit run missing.py\n```\n" + "x ".repeat(200);
    const facts = extractFacts(snap({ readme, paths: ["Chatbot.py", "api/main.py"], files: { "requirements.txt": "streamlit\n" } }));
    const cmds = commandsOf(facts);
    assert.ok(cmds.includes("streamlit run Chatbot.py"));
    assert.ok(cmds.includes("uvicorn api.main:app --reload"));
    assert.ok(!cmds.some((c) => c.includes("missing.py")), "files that don't exist are ignored");
  });

  test("a link list with only a CI script is still a docs repo (sindresorhus/awesome)", () => {
    const facts = extractFacts(snap({ paths: ["readme.md", "contributing.md", ".github/workflows/repo_linter.sh", ".github/workflows/main.yml"] }));
    assert.equal(facts.repoType, "docs");
    assert.ok(!facts.missing.some((m) => /tests|dependency/i.test(m)), facts.missing.join(" | "));
  });

  test("a .env inside tests/ is not reported as a leaked secret (pallets/flask)", () => {
    const facts = extractFacts(snap({ paths: ["tests/test_apps/.env", "src/flask/app.py"], files: { "pyproject.toml": "[project]\ndependencies = []\n" } }));
    assert.ok(!facts.missing.some((m) => /\.env file is committed/.test(m)));
  });

  test("a committed root .env is still reported, and only its variable names are kept (fastapi template)", () => {
    const facts = extractFacts(snap({ files: { ".env": "SECRET_KEY=changethis\nFIRST_SUPERUSER=admin@example.com\n", "pyproject.toml": "[project]\n" } }));
    assert.ok(facts.missing.some((m) => /\.env file is committed/.test(m)));
    assert.deepEqual(facts.envVars.map((v) => v.name), ["SECRET_KEY", "FIRST_SUPERUSER"]);
    assert.ok(!JSON.stringify(facts).includes("changethis"), "values never leave the extractor");
  });

  test("env variables documented only in a README code block are found (node-express-realworld-example-app)", () => {
    const readme = "## Environment variables\n```\nDATABASE_URL=\nJWT_SECRET=\n```\nNot a var: `a=b`\n" + "x ".repeat(200);
    const facts = extractFacts(snap({ readme, files: { "package.json": JSON.stringify({ scripts: { start: "nx serve" } }) } }));
    assert.deepEqual(facts.envVars.map((v) => `${v.name}@${v.source}`), ["DATABASE_URL@README", "JWT_SECRET@README"]);
  });

  test("README `docker run` line is used for the image the Dockerfile builds (docker/welcome-to-docker)", () => {
    const readme = "```\ndocker run -d -p 8088:80 docker/welcome-to-docker\n```\n```\ndocker build -t welcome-to-docker .\ndocker run -d -p 8088:3000 --name w welcome-to-docker\n```\n" + "x ".repeat(200);
    const facts = extractFacts(snap({ repo: "welcome-to-docker", readme, paths: ["Dockerfile"] }));
    assert.ok(commandsOf(facts).includes("docker run -d -p 8088:3000 --name w welcome-to-docker"));
  });

  test("example apps are not listed as the project (pallets/flask examples/)", () => {
    const facts = extractFacts(
      snap({ files: { "pyproject.toml": "[project]\n", "examples/celery/requirements.txt": "celery\n", "examples/tutorial/pyproject.toml": "[project]\n" } })
    );
    assert.deepEqual(facts.projects.map((p) => p.dir), ["."]);
  });

  test("an examples-only repo keeps its projects", () => {
    const facts = extractFacts(snap({ files: { "examples/demo/package.json": JSON.stringify({ scripts: { dev: "vite" } }) } }));
    assert.equal(facts.projects.length, 1);
  });

  test("key file selection: root .env only, example folders last", () => {
    const keys = selectKeyFiles([".env", "tests/apps/.env", "examples/a/package.json", "web/package.json", "package.json"]);
    assert.deepEqual(keys, [".env", "package.json", "web/package.json", "examples/a/package.json"]);
  });
});

describe("validator counters used by the evals", () => {
  const facts = extractFacts(
    snap({ paths: ["src/index.js"], files: { "package.json": JSON.stringify({ scripts: { dev: "vite" } }), ".env.example": "API_KEY=\n" } })
  );

  test("counts unverified commands and invented env vars and folders", () => {
    const guide = validateGuide(
      {
        summary: "A demo.",
        setup_steps: [{ title: "Run", commands: ["npm run dev", "npm run magic", "# note"] }],
        env_vars: [{ name: "API_KEY" }, { name: "MADE_UP" }],
        structure: [{ path: "src" }, { path: "imaginary" }],
      },
      facts,
      ""
    );
    assert.deepEqual(guide.checks, {
      aiCommands: 2,
      unverifiedCommands: 1,
      aiEnvVars: 2,
      inventedEnvVars: 1,
      aiFolders: 2,
      inventedFolders: 1,
      stepsFromFacts: false,
      cloneAdded: true,
      runAdded: false,
      alternativesMoved: 0,
      useAndBuildSplit: false,
    });
  });

  test("puts the run command back when the AI drops it (gothinkster/node-express-realworld-example-app)", () => {
    const f = extractFacts(snap({ files: { "package.json": JSON.stringify({ scripts: { start: "nx serve api" } }) } }));
    const guide = validateGuide({ summary: "An API.", setup_steps: [{ title: "Install", commands: ["npm install"] }] }, f, "");
    assert.ok(guide.setupSteps.some((st) => st.commands.some((c) => c.command === "npm start")));
    assert.equal(guide.checks.runAdded, true);
  });

  test("does not add the run step again when the AI kept it", () => {
    const f = extractFacts(snap({ files: { "package.json": JSON.stringify({ scripts: { start: "nx serve api" } }) } }));
    const guide = validateGuide({ summary: "An API.", setup_steps: [{ title: "Start", commands: ["npm  start"] }] }, f, "");
    assert.equal(guide.setupSteps.filter((st) => st.commands.some((c) => c.command.replace(/\s+/g, " ") === "npm start")).length, 1);
    assert.equal(guide.checks.runAdded, false);
  });

  test("long summaries end at a full sentence, not mid-word", () => {
    const long = `${"This tool helps developers. ".repeat(30)}It solves the problem of unclear READMEs.`;
    const guide = validateGuide({ summary: long }, facts, "");
    assert.ok(guide.summary.length <= 600);
    assert.ok(guide.summary.endsWith("."), guide.summary.slice(-30));
  });
});

describe("eval scoring", () => {
  const result = {
    facts: { repoType: "code" },
    generatedBy: "ai",
    guide: {
      setupSteps: [
        { title: "Clone", commands: [{ command: "git clone https://github.com/o/r.git" }] },
        { title: "Run", commands: [{ command: "npm run dev" }] },
      ],
      envVars: [{ name: "A" }],
      missing: ["No license, so others can't legally reuse the code"],
      checks: { aiCommands: 3, unverifiedCommands: 1, aiEnvVars: 1, inventedEnvVars: 0, aiFolders: 0, inventedFolders: 0, cloneAdded: false },
    },
  };

  test("a correct guide passes every check", () => {
    const score = scoreCase({ repoType: "code", run: ["npm run dev"], env: ["A"], flags: ["license"], noFlags: ["tests"] }, result);
    assert.equal(score.pass, true, JSON.stringify(score.checks.filter((c) => !c.pass)));
    assert.equal(score.envRecall, 1);
  });

  test("a wrong run command, missing env var and wrong warning are caught", () => {
    const score = scoreCase({ run: ["yarn dev"], env: ["A", "B"], noFlags: ["license"], forbid: ["npm run"] }, result);
    const failed = score.checks.filter((c) => !c.pass).map((c) => c.name);
    assert.deepEqual(failed, ["run command", "env variables", 'does not flag "license"', 'no "npm run"']);
    assert.equal(score.envRecall, 0.5);
  });

  test("an empty step and a missing clone step are caught", () => {
    const bad = { ...result, guide: { ...result.guide, setupSteps: [{ title: "Run", commands: [] }] } };
    const failed = scoreCase({}, bad).checks.filter((c) => !c.pass).map((c) => c.name);
    assert.deepEqual(failed, ["starts with clone", "no empty steps"]);
  });

  test("summary adds up AI counters and timing", () => {
    const rows = [
      { repo: "a", ms: 1000, result, score: scoreCase({ run: ["npm run dev"] }, result) },
      { repo: "b", ms: 3000, result: { ...result, generatedBy: "facts-only" }, score: scoreCase({ run: ["yarn dev"] }, result) },
      { repo: "c", ms: 0, error: "404" },
    ];
    const s = summarize(rows);
    assert.equal(s.passed, 1);
    assert.equal(s.errors, 1);
    assert.equal(s.runAccuracy, 0.5);
    assert.equal(s.aiAnswered, 1);
    assert.equal(s.fallbacks, 1);
    assert.equal(s.unverifiedCommands, 1);
    assert.equal(s.medianMs, 2000);
  });
});

describe("AI request deadline", () => {
  const { explainRepo } = require("../repoGuide/llm");
  const facts = extractFacts(snap({ files: { "package.json": JSON.stringify({ scripts: { dev: "vite" } }) } }));

  test("every AI request carries a hard abort deadline, not only an idle timeout", async () => {
    let opts;
    const http = { post: async (_u, _b, o) => { opts = o; return { data: { choices: [{ message: { content: JSON.stringify({ summary: "S." }) } }] } }; } };
    await explainRepo(facts, "", { apiKey: "k", http, deadline: Date.now() + 50000 });
    assert.ok(opts.signal instanceof AbortSignal);
  });

  test("a request cut by the deadline returns the facts-only guide without a second try", async () => {
    let calls = 0;
    const http = { post: async () => { calls += 1; throw Object.assign(new Error("canceled"), { code: "ERR_CANCELED", name: "CanceledError" }); } };
    const out = await explainRepo(facts, "", { apiKey: "k", http, deadline: Date.now() + 50000 });
    assert.equal(calls, 1);
    assert.equal(out.source, "facts-only");
    assert.match(out.warning, /too long/);
  });

  test("a trickling server is cut at the deadline (real HTTP)", async () => {
    const httpLib = require("node:http");
    const axios = require("axios");
    const server = httpLib.createServer((_req, res) => {
      res.writeHead(200, { "Content-Type": "application/json" });
      const t = setInterval(() => res.write(" "), 200); // keep-alive bytes, never finishes
      res.on("close", () => clearInterval(t));
    });
    await new Promise((r) => server.listen(0, r));
    const url = `http://127.0.0.1:${server.address().port}`;
    const http = { post: (_u, body, o) => axios.post(url, body, o) };
    const started = Date.now();
    // 13 s budget -> attempt allowed, request deadline = 11 s. Shrink with a fake clock instead of waiting.
    const out = await explainRepo(facts, "", { apiKey: "k", http, deadline: Date.now() + 13000 });
    const took = Date.now() - started;
    server.closeAllConnections?.();
    server.close();
    assert.equal(out.source, "facts-only");
    assert.ok(took < 12500, `took ${took} ms`);
  });
});
