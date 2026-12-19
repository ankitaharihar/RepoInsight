#!/usr/bin/env node
// Repo Guide evals: runs the real pipeline on the repos in dataset.json and
// scores each guide against hand-checked expectations.
//
//   npm run eval                 full run (GitHub + AI). Uses ~1-2 OpenRouter requests per repo.
//   npm run eval -- --facts-only  no AI: measures the fact extraction alone (free)
//   npm run eval -- --only flask  run only repos whose name contains "flask"
//   --fail-on-miss               exit with an error if any repo is not fully correct (used in CI)
//
// Writes evals/results/<mode>.json and evals/results/<mode>.md

const path = require("path");
const fs = require("fs");
require("dotenv").config({ path: path.join(__dirname, "..", ".env") });
const axios = require("axios");
const { generateRepoGuide } = require("../repoGuide");
const { scoreCase, summarize } = require("./score");

const args = process.argv.slice(2);
const factsOnly = args.includes("--facts-only");
const onlyIdx = args.indexOf("--only");
const only = onlyIdx >= 0 ? String(args[onlyIdx + 1] || "").toLowerCase() : "";
const mode = factsOnly ? "facts-only" : "full";
const failOnMiss = args.includes("--fail-on-miss");

if (!factsOnly && !process.env.OPENROUTER_API_KEY) {
  console.error("OPENROUTER_API_KEY is not set in backend/.env. Use --facts-only to run without AI.");
  process.exit(1);
}
if (!process.env.GITHUB_TOKEN) console.warn("⚠ GITHUB_TOKEN is not set: GitHub allows only 60 requests/hour.\n");

const githubClient = axios.create({
  baseURL: "https://api.github.com",
  headers: {
    Accept: "application/vnd.github+json",
    ...(process.env.GITHUB_TOKEN ? { Authorization: `Bearer ${process.env.GITHUB_TOKEN}` } : {}),
  },
  timeout: 20000,
});
// Every repo is generated fresh: no cache.
const noCache = { cacheGet: async () => null, cacheSet: async () => {} };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const pct = (x) => (x === null ? "n/a" : `${Math.round(x * 100)}%`);
const secs = (ms) => (ms === null ? "n/a" : `${(ms / 1000).toFixed(1)}s`);

async function main() {
  const { cases } = JSON.parse(fs.readFileSync(path.join(__dirname, "dataset.json"), "utf8"));
  const selected = cases.filter((c) => !only || c.repo.toLowerCase().includes(only));
  console.log(`Repo Guide evals · mode: ${mode} · ${selected.length} repos · model: ${factsOnly ? "-" : process.env.OPENROUTER_MODEL || "openrouter/free"}\n`);

  const rows = [];
  for (const [i, testCase] of selected.entries()) {
    const started = Date.now();
    try {
      const { result } = await generateRepoGuide(testCase.repo, { githubClient, factsOnly, cache: noCache });
      const ms = Date.now() - started;
      const score = scoreCase(testCase.expect, result);
      rows.push({ repo: testCase.repo, set: testCase.set, kind: testCase.kind, ms, result, score });
      const failed = score.checks.filter((c) => !c.pass);
      console.log(`${score.pass ? "✅" : "❌"} ${testCase.repo}  (${secs(ms)}, ${result.generatedBy}${result.model ? ` · ${result.model}` : ""})`);
      for (const c of failed) console.log(`     ✗ ${c.name}${c.detail ? `: ${c.detail}` : ""}`);
      if (result.warning) console.log(`     ℹ ${result.warning}`);
    } catch (error) {
      rows.push({ repo: testCase.repo, set: testCase.set, kind: testCase.kind, ms: Date.now() - started, error: error.message });
      console.log(`💥 ${testCase.repo}: ${error.message}`);
    }
    // Free models allow 20 requests/minute.
    if (!factsOnly && i < selected.length - 1) await sleep(4000);
  }

  const s = summarize(rows);
  const lines = [
    `# Repo Guide eval results (${mode})`,
    "",
    `Run on ${new Date().toISOString().slice(0, 10)} · ${s.cases} repos · model: ${factsOnly ? "none (facts only)" : process.env.OPENROUTER_MODEL || "openrouter/free"}`,
    "",
    "| Metric | Result |",
    "|---|---|",
    `| Repos fully correct | **${s.passed}/${s.cases - s.errors}** |`,
    ...["tuning", "holdout"].map((set) => {
      const part = rows.filter((r) => r.set === set && !r.error);
      return `| … ${set} repos | ${part.filter((r) => r.score.pass).length}/${part.length} |`;
    }),
    `| Checks passed | ${s.checksPassed}/${s.checksTotal} |`,
    `| Correct run command | ${pct(s.runAccuracy)} |`,
    `| Correct install command | ${pct(s.installAccuracy)} |`,
    `| Required env variables found | ${pct(s.envRecall)} |`,
    `| Repo type (code vs docs) | ${pct(s.repoTypeAccuracy)} |`,
    `| Wrong "missing" warnings | ${s.wrongFlags} |`,
  ];
  if (!factsOnly) {
    lines.push(
      `| AI answered (no fallback) | ${s.aiAnswered}/${s.cases - s.errors} |`,
      `| AI commands not found in repo files (marked unverified) | ${s.unverifiedCommands}/${s.aiCommands} (${pct(s.aiCommands ? s.unverifiedCommands / s.aiCommands : null)}) |`,
      `| Env variables invented by the AI (removed) | ${s.inventedEnvVars}/${s.aiEnvVars} |`,
      `| Folders invented by the AI (removed) | ${s.inventedFolders}/${s.aiFolders} |`,
      `| AI forgot the clone step (added back) | ${s.cloneAdded} |`,
      `| AI dropped the run command (added back) | ${s.runAdded} |`,
      `| Install alternatives moved to a note | ${s.alternativesMoved} |`,
      `| "Use the app" split from "build from source" | ${s.useAndBuildSplit} |`
    );
  }
  lines.push(`| Time per repo (median / slowest 10%) | ${secs(s.medianMs)} / ${secs(s.p90Ms)} |`, "", "## Per repo", "", "| Repo | Set | Kind | Result | Failed checks | Time |", "|---|---|---|---|---|---|");
  for (const r of rows) {
    const failed = r.error ? `error: ${r.error}` : r.score.checks.filter((c) => !c.pass).map((c) => c.name).join(", ") || "-";
    lines.push(`| ${r.repo} | ${r.set} | ${r.kind} | ${r.error ? "💥" : r.score.pass ? "✅" : "❌"} | ${failed} | ${secs(r.ms)} |`);
  }

  const outDir = path.join(__dirname, "results");
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, `${mode}.md`), `${lines.join("\n")}\n`);
  fs.writeFileSync(
    path.join(outDir, `${mode}.json`),
    JSON.stringify({ mode, date: new Date().toISOString(), summary: s, rows: rows.map(({ result, ...r }) => ({ ...r, generatedBy: result?.generatedBy, model: result?.model, checks: result?.guide?.checks })) }, null, 2)
  );

  console.log(`\n${lines.slice(4, lines.indexOf("## Per repo") - 1).join("\n")}`);
  console.log(`\nSaved: evals/results/${mode}.md`);
  if (failOnMiss && (s.errors > 0 || s.passed < s.cases)) {
    console.error(`\n${s.cases - s.passed} repo(s) not fully correct.`);
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
