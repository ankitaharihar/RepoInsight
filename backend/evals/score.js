// Scores one Repo Guide result against the hand-checked expectations in dataset.json.
// Pure functions, so the scoring itself is unit-tested (test/evals.test.js).

const lower = (s) => String(s || "").toLowerCase();

function allCommands(guide) {
  return (guide?.setupSteps || []).flatMap((step) => step.commands || []).filter((c) => !c.comment).map((c) => c.command);
}

const hasAny = (commands, wanted) => wanted.some((w) => commands.some((c) => lower(c).includes(lower(w))));

/**
 * Returns { checks: [{ name, pass, detail }], pass, envRecall }.
 * Only the expectations a case defines are checked.
 */
function scoreCase(expect, result) {
  const guide = result.guide || {};
  const commands = allCommands(guide);
  const missing = guide.missing || [];
  const envNames = new Set((guide.envVars || []).map((v) => v.name));
  const checks = [];
  const add = (name, pass, detail = "") => checks.push({ name, pass, detail });

  if (expect.repoType) add("repo type", result.facts?.repoType === expect.repoType, `got ${result.facts?.repoType}`);
  if (expect.run) add("run command", hasAny(commands, expect.run), `wanted one of: ${expect.run.join(" | ")}`);
  if (expect.install) add("install command", hasAny(commands, expect.install), `wanted one of: ${expect.install.join(" | ")}`);

  let envRecall = null;
  if (expect.env) {
    const found = expect.env.filter((name) => envNames.has(name));
    envRecall = found.length / expect.env.length;
    add("env variables", envRecall === 1, `${found.length}/${expect.env.length} found`);
  }
  for (const flag of expect.flags || []) {
    add(`flags "${flag}"`, missing.some((m) => new RegExp(flag, "i").test(m)));
  }
  for (const flag of expect.noFlags || []) {
    const wrong = missing.find((m) => new RegExp(flag, "i").test(m));
    add(`does not flag "${flag}"`, !wrong, wrong || "");
  }
  for (const bad of expect.forbid || []) {
    const hit = commands.find((c) => lower(c).includes(lower(bad)));
    add(`no "${bad}"`, !hit, hit || "");
  }
  for (const bad of expect.forbidTitles || []) {
    const hit = (guide.setupSteps || []).find((s) => lower(s.title).includes(lower(bad)));
    add(`no step about "${bad}"`, !hit, hit?.title || "");
  }
  // Every guide must start from a clean clone and never show an empty step.
  add("starts with clone", /^git clone\b/.test(commands[0] || ""));
  const empty = (guide.setupSteps || []).find((s) => !(s.commands || []).length && !s.note);
  add("no empty steps", !empty, empty?.title || "");

  return { checks, pass: checks.every((c) => c.pass), envRecall };
}

const median = (xs) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const percentile = (xs, p) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)];
};

/** Totals across all cases. `rows` are { repo, score, result, ms, error }. */
function summarize(rows) {
  const ok = rows.filter((r) => !r.error);
  const allChecks = ok.flatMap((r) => r.score.checks);
  const byName = (prefix) => allChecks.filter((c) => c.name.startsWith(prefix));
  const rate = (list) => (list.length ? list.filter((c) => c.pass).length / list.length : null);

  const ai = ok.filter((r) => r.result.generatedBy === "ai");
  const aiChecks = ai.map((r) => r.result.guide.checks).filter(Boolean);
  const sum = (key) => aiChecks.reduce((n, c) => n + (c[key] || 0), 0);
  const envRecalls = ok.map((r) => r.score.envRecall).filter((x) => x !== null);

  return {
    cases: rows.length,
    errors: rows.length - ok.length,
    passed: ok.filter((r) => r.score.pass).length,
    checksPassed: allChecks.filter((c) => c.pass).length,
    checksTotal: allChecks.length,
    runAccuracy: rate(byName("run command")),
    installAccuracy: rate(byName("install command")),
    envRecall: envRecalls.length ? envRecalls.reduce((a, b) => a + b, 0) / envRecalls.length : null,
    repoTypeAccuracy: rate(byName("repo type")),
    wrongFlags: byName("does not flag").filter((c) => !c.pass).length,
    aiAnswered: ai.length,
    fallbacks: ok.length - ai.length,
    aiCommands: sum("aiCommands"),
    unverifiedCommands: sum("unverifiedCommands"),
    aiEnvVars: sum("aiEnvVars"),
    inventedEnvVars: sum("inventedEnvVars"),
    aiFolders: sum("aiFolders"),
    inventedFolders: sum("inventedFolders"),
    cloneAdded: aiChecks.filter((c) => c.cloneAdded).length,
    runAdded: aiChecks.filter((c) => c.runAdded).length,
    alternativesMoved: aiChecks.reduce((n, c) => n + (c.alternativesMoved || 0), 0),
    useAndBuildSplit: aiChecks.filter((c) => c.useAndBuildSplit).length,
    medianMs: median(ok.map((r) => r.ms)),
    p90Ms: percentile(ok.map((r) => r.ms), 90),
  };
}

module.exports = { scoreCase, summarize, allCommands, median, percentile };
