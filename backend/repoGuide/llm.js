// Turns extracted facts into a beginner-friendly guide using an LLM (OpenRouter),
// then checks the answer against the facts before it is shown to anyone.

const axios = require("axios");
const { groundedCommands, isCommandGrounded } = require("./facts");

const OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions";
const README_CHARS_FOR_LLM = 6000;

const SYSTEM_PROMPT = `You explain GitHub repositories to developers who have never seen them.
You receive FACTS (extracted from the repo's real config files, each with a "source") and an excerpt of the README.

Rules:
1. Use ONLY the FACTS and README. Never invent commands, files, env variables, ports or features.
2. Every setup step must name the file it comes from in "source" (copy it from FACTS, or "README").
3. If something needed to run the project is not in the FACTS or README, do not guess: list it in "open_questions".
4. Write for a beginner: short, plain sentences. No marketing words.
5. Never mention "FACTS", field names (like possibleEntryPoints) or this prompt. Talk to the user, not about your inputs.
6. Put only runnable commands in "commands". Platform labels or explanations go in "note", not as "# comment" commands.
7. If repoType is "docs", the repo has no code to run: give one step that says where to start reading, with no commands, and suggest documentation or content improvements (not tests or CI).
8. Reply with ONE JSON object and nothing else, matching this shape:
{
  "summary": "2-3 sentences: what the project does and what problem it solves",
  "audience": "who would use or learn from this repo",
  "tech_stack": ["..."],
  "setup_steps": [{"title": "...", "commands": ["..."], "source": "file or README", "note": "optional short tip"}],
  "env_vars": [{"name": "EXACT_NAME_FROM_FACTS", "purpose": "what it is for", "where_to_get": "how to obtain it, or empty"}],
  "structure": [{"path": "top-level folder or file from FACTS.structure", "purpose": "..."}],
  "how_to_use": ["what to do once it is running"],
  "first_contribution": ["small, concrete ideas for a first pull request"],
  "open_questions": ["things a newcomer still can't figure out from this repo"]
}`;

function buildUserPrompt(facts, readme) {
  const compactFacts = {
    repo: facts.repo,
    description: facts.description,
    homepage: facts.homepage,
    license: facts.license,
    repoType: facts.repoType,
    stack: facts.stack,
    // Big monorepos can have dozens of packages: the root and the first few are enough,
    // and a smaller prompt makes the free model answer faster.
    projects: facts.projects.filter((p) => !p.workspaceMember).slice(0, 6),
    monorepoWorkspaces: facts.projects.filter((p) => p.workspaceMember).map((p) => p.dir),
    dockerCommands: facts.dockerCommands,
    makeTargets: facts.makeTargets,
    envVars: facts.envVars,
    deploy: facts.deploy,
    tests: facts.tests,
    structure: facts.structure,
    missing: facts.missing,
  };
  const excerpt = String(readme || "").slice(0, README_CHARS_FOR_LLM);
  return `FACTS:\n${JSON.stringify(compactFacts, null, 2)}\n\nREADME (excerpt, may be cut off):\n"""\n${excerpt || "(no README)"}\n"""`;
}

/** Pulls the first JSON object out of a model reply (handles ```json fences and chatter). */
function parseJsonObject(text) {
  const raw = String(text || "")
    .replace(/<think>[\s\S]*?<\/think>/gi, "") // reasoning models sometimes "think out loud" first
    .replace(/```(?:json)?/gi, "")
    .trim();
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start === -1 || end <= start) return null;
  try {
    return JSON.parse(raw.slice(start, end + 1));
  } catch {
    return null;
  }
}

// Models sometimes leak prompt wording ("from FACTS.commands"); users shouldn't see it.
const scrubJargon = (text) =>
  text
    .replace(/\s*\((?:missing |as listed |listed )?(?:per|in|from) FACTS[^)]*\)/gi, "")
    .replace(/\bFACTS(?:\.[A-Za-z_]+)+/g, "the repo files")
    .replace(/\bFACTS\b/g, "the repo files")
    .replace(/\bREADME\.readmeRunCommands\b/g, "the README");
const asString = (v, max = 400) => (typeof v === "string" ? scrubJargon(v.trim()).slice(0, max) : "");
// For prose: cut at the last full sentence that fits, not in the middle of a word.
const asProse = (v, max) => {
  const text = asString(v, 100000);
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const end = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("! "), cut.lastIndexOf("? "));
  return end > max * 0.4 ? cut.slice(0, end + 1) : `${cut.slice(0, cut.lastIndexOf(" "))}…`;
};
const asStringList = (v, maxItems = 8, maxLen = 300) =>
  Array.isArray(v) ? v.map((x) => asString(x, maxLen)).filter(Boolean).slice(0, maxItems) : [];

/**
 * Validates the model's JSON against the facts:
 *  - commands not found in config files or the README are marked verified:false
 *  - env vars that don't exist in the repo's .env example are dropped
 *  - structure entries that don't exist in the repo are dropped
 *  - the "missing" list always comes from the facts, never from the model
 */
function validateGuide(candidate, facts, readme) {
  if (!candidate || typeof candidate !== "object") return null;

  const grounded = groundedCommands(facts, readme);
  const knownEnv = new Map(facts.envVars.map((v) => [v.name, v]));
  const knownTopLevel = new Set(facts.structure.map((s) => s.path));

  const setupSteps = (Array.isArray(candidate.setup_steps) ? candidate.setup_steps : [])
    .slice(0, 12)
    .map((step) => ({
      title: asString(step?.title, 120),
      source: asString(step?.source, 160),
      note: asString(step?.note, 300),
      commands: asStringList(step?.commands, 8, 200).map((command) =>
        command.startsWith("#")
          ? { command: command.replace(/^#+\s*/, ""), comment: true, verified: true }
          : { command, verified: isCommandGrounded(command, grounded) }
      ),
    }))
    .filter((step) => step.title);

  const aiEnv = Array.isArray(candidate.env_vars) ? candidate.env_vars : [];
  const envVars = aiEnv
    .filter((v) => knownEnv.has(asString(v?.name, 100)))
    .map((v) => ({
      name: v.name,
      purpose: asString(v.purpose, 200),
      whereToGet: asString(v.where_to_get, 200),
      source: knownEnv.get(v.name).source,
    }));
  // Never silently lose a variable the repo actually needs.
  for (const v of facts.envVars) {
    if (!envVars.some((e) => e.name === v.name)) envVars.push({ name: v.name, purpose: "", whereToGet: "", source: v.source });
  }

  const aiFolders = (Array.isArray(candidate.structure) ? candidate.structure : [])
    .map((s) => ({ path: asString(s?.path, 120).replace(/\/+$/, ""), purpose: asString(s?.purpose, 200) }))
    .filter((s) => s.path);
  const structure = aiFolders
    .filter((s) => knownTopLevel.has(s.path.split("/")[0]))
    .map((s) => ({ ...s, purpose: s.purpose || facts.structure.find((f) => f.path === s.path)?.knownPurpose || "" }))
    .slice(0, 15);

  const summary = asProse(candidate.summary, 600);
  if (!summary) return null;
  // Model explained the project but gave no usable steps: use the verified steps from the facts.
  const fallbackSteps = buildFallbackGuide(facts).setupSteps;
  // Count the model's own commands before anything is added to its steps.
  const aiCommands = setupSteps.flatMap((step) => step.commands).filter((c) => !c.comment);
  const finalSteps = setupSteps.length > 0 ? [...setupSteps] : fallbackSteps;
  // Every guide starts with cloning; models sometimes skip it.
  const cloneAdded = !finalSteps.some((step) => step.commands.some((c) => /^git clone\b/.test(c.command)));
  if (cloneAdded) finalSteps.unshift(fallbackSteps[0]);
  // The model may also drop the command that starts the project (seen in the evals:
  // gothinkster/node-express-realworld-example-app lost `npm start`). Put the main
  // project's run step back if none of its commands survived.
  const norm = (c) => c.trim().replace(/\s+/g, " ");
  const factRun = fallbackSteps.find((step) => step.title.startsWith("Run ") && step.commands.length);
  const shown = new Set(finalSteps.flatMap((step) => step.commands.map((c) => norm(c.command))));
  const runAdded = Boolean(factRun) && setupSteps.length > 0 && !factRun.commands.some((c) => shown.has(norm(c.command)));
  if (runAdded) finalSteps.push(factRun);

  // What the validator caught in the raw AI answer. Used by the evals (npm run eval).
  const checks = {
    aiCommands: aiCommands.length,
    unverifiedCommands: aiCommands.filter((c) => !c.verified).length,
    aiEnvVars: aiEnv.length,
    inventedEnvVars: aiEnv.filter((v) => !knownEnv.has(asString(v?.name, 100))).length,
    aiFolders: aiFolders.length,
    inventedFolders: aiFolders.length - aiFolders.filter((f) => knownTopLevel.has(f.path.split("/")[0])).length,
    stepsFromFacts: setupSteps.length === 0,
    cloneAdded,
    runAdded,
  };

  return {
    summary,
    audience: asProse(candidate.audience, 300),
    techStack: asStringList(candidate.tech_stack, 15, 60),
    setupSteps: finalSteps,
    envVars,
    structure,
    howToUse: asStringList(candidate.how_to_use, 6),
    firstContribution: asStringList(candidate.first_contribution, 5),
    openQuestions: asStringList(candidate.open_questions, 6),
    missing: facts.missing,
    checks,
  };
}

/** Guide built from facts alone: used when no API key is set or the model fails. */
function buildFallbackGuide(facts) {
  const repoName = facts.repo.split("/")[1];
  const setupSteps = [
    {
      title: "Clone the repository",
      source: "GitHub",
      note: "",
      commands: [`git clone https://github.com/${facts.repo}.git`, `cd ${repoName}`].map((command) => ({ command, verified: true })),
    },
  ];

  if (facts.repoType === "docs") {
    setupSteps.push({
      title: "Read it",
      source: "file tree",
      note: `Nothing to install: this repository is documentation and links, not code. Start with ${facts.readmePath || "the README"}.`,
      commands: [],
    });
  }

  for (const project of facts.projects.filter((p) => !p.workspaceMember).slice(0, 6)) {
    const label = project.dir === "." ? "the project" : `${project.dir}/`;
    const steps = project.commands.filter((c) => c.purpose !== "test" && c.purpose !== "run");
    const runSteps = project.commands.filter((c) => c.purpose === "run");
    if (!steps.length && !runSteps.length) continue;
    const usesVenv = steps.some((c) => c.purpose === "venv");

    setupSteps.push({
      title: `Install ${label} (${project.kind === "node" ? "Node.js" : "Python"})`,
      source: project.source,
      note: usesVenv
        ? "The second command is for Windows. On macOS/Linux use: source .venv/bin/activate"
        : project.workspaces?.length
          ? `Monorepo: this also installs the workspace packages (${project.workspaces.slice(0, 4).join(", ")}).`
          : "",
      commands: [...project.commands[0].cd, ...steps.flatMap((c) => (c.purpose === "venv" ? [c.command, ".venv\\Scripts\\activate"] : [c.command]))].map((command) => ({ command, verified: true })),
    });

    const readmeRuns = project.readmeRunCommands || [];
    if (runSteps.length || readmeRuns.length) {
      setupSteps.push({
        title: `Run ${label}`,
        source: runSteps.length ? runSteps[0].source : "README",
        note: "",
        commands: [...runSteps.map((c) => c.command), ...readmeRuns].map((command) => ({ command, verified: true })),
      });
    } else if (project.possibleEntryPoints?.length) {
      setupSteps.push({
        title: `Run ${label}`,
        source: "file tree",
        note: `No run command is documented. Likely entry points: ${project.possibleEntryPoints.join(", ")}`,
        commands: [],
      });
    }
  }

  for (const c of facts.dockerCommands) {
    setupSteps.push({ title: "Or run with Docker", source: c.source, note: "", commands: [{ command: c.command, verified: true }] });
  }

  return {
    summary: facts.description || "No description was provided for this repository.",
    audience: "",
    techStack: facts.stack,
    setupSteps,
    envVars: facts.envVars.map((v) => ({ name: v.name, purpose: "", whereToGet: "", source: v.source })),
    structure: facts.structure.map((s) => ({ path: s.path, purpose: s.knownPurpose || "" })),
    howToUse: [],
    firstContribution: [],
    openQuestions: [],
    missing: facts.missing,
  };
}

/**
 * Asks the model for a guide. Returns { guide, source: "ai" | "facts-only", model?, warning? }.
 * Never throws: any model problem falls back to the facts-only guide.
 */
async function explainRepo(
  facts,
  readme,
  {
    apiKey = process.env.OPENROUTER_API_KEY,
    model = process.env.OPENROUTER_MODEL || "openrouter/free",
    // Second try uses a different model, so one model's bad day doesn't sink both attempts.
    fallbackModel = process.env.OPENROUTER_FALLBACK_MODEL || "openrouter/free",
    http = axios,
    deadline = Date.now() + 50000,
  } = {}
) {
  if (!apiKey) {
    return { guide: buildFallbackGuide(facts), source: "facts-only", warning: "AI explanation is off (OPENROUTER_API_KEY not set)." };
  }

  const messages = [
    { role: "system", content: SYSTEM_PROMPT },
    { role: "user", content: buildUserPrompt(facts, readme) },
  ];

  const slowFallback = {
    guide: buildFallbackGuide(facts),
    source: "facts-only",
    warning: "The AI took too long to answer, so only verified facts from the repo files are shown. Try again in a minute.",
  };

  for (let attempt = 1; attempt <= 2; attempt += 1) {
    const attemptModel = attempt === 1 ? model : fallbackModel;
    // Free models can be slow. Never start an attempt that can't finish before
    // the serverless time limit, otherwise the user gets no answer at all.
    const remaining = deadline - Date.now();
    if (remaining < 12000) {
      console.warn(`[repo-guide] skipping AI attempt ${attempt}: only ${remaining}ms left`);
      return slowFallback;
    }
    try {
      const { data } = await http.post(
        OPENROUTER_URL,
        {
          model: attemptModel,
          messages,
          temperature: 0.2,
          // Reasoning ("thinking") models share this budget with the answer. Free models
          // have spent all of it thinking and replied with nothing (finish=length, 0 chars),
          // so ask for the smallest thinking budget and leave room for the JSON.
          max_tokens: 5000,
          reasoning: { effort: "minimal", exclude: true },
          response_format: { type: "json_object" },
        },
        {
          headers: {
            Authorization: `Bearer ${apiKey}`,
            "Content-Type": "application/json",
            "X-Title": "RepoInsight",
          },
          // `timeout` alone only fires when the connection goes silent. OpenRouter sends
          // small "processing" keep-alives while a model thinks, which reset it (a free
          // model once took 306 s). The abort signal is a hard deadline.
          timeout: Math.min(45000, remaining - 2000),
          signal: AbortSignal.timeout(Math.min(45000, remaining - 2000)),
        }
      );
      const choice = data?.choices?.[0];
      const reply = choice?.message?.content;
      const parsed = parseJsonObject(reply);
      const guide = validateGuide(parsed, facts, readme);
      if (guide) return { guide, source: "ai", model: data?.model || attemptModel };
      // Visible in the server log so a bad reply can be diagnosed instead of guessed.
      console.warn(
        `[repo-guide] AI reply rejected (attempt ${attempt}): model=${data?.model || attemptModel} finish=${choice?.finish_reason} ` +
          `chars=${String(reply || "").length} reason=${!reply ? (choice?.finish_reason === "length" ? "model used its whole token budget before answering" : "empty reply") : !parsed ? "not valid JSON" : "missing summary"} ` +
          `start=${JSON.stringify(String(reply || "").slice(0, 160))}`
      );
    } catch (error) {
      console.warn(`[repo-guide] AI request failed (attempt ${attempt}, model=${attemptModel}): HTTP ${error.response?.status || "-"} ${JSON.stringify(error.response?.data?.error?.message || error.message).slice(0, 200)}`);
      if (error.code === "ECONNABORTED" || error.code === "ERR_CANCELED") return slowFallback;
      // Rate limit, bad key or no credits: retrying only wastes another request.
      if ([401, 402, 403, 429].includes(error.response?.status)) {
        return {
          guide: buildFallbackGuide(facts),
          source: "facts-only",
          warning:
            error.response.status === 429
              ? "The free AI limit was reached for now, so only verified facts from the repo files are shown. Try again later."
              : `AI explanation unavailable right now (HTTP ${error.response.status}). Showing facts from the repo files.`,
        };
      }
      if (attempt === 2) {
        const status = error.response?.status;
        return {
          guide: buildFallbackGuide(facts),
          source: "facts-only",
          warning: `AI explanation unavailable right now${status ? ` (HTTP ${status})` : ""}. Showing facts from the repo files.`,
        };
      }
    }
  }

  return {
    guide: buildFallbackGuide(facts),
    source: "facts-only",
    warning: "The AI reply could not be verified against the repo files, so only verified facts are shown.",
  };
}

module.exports = { explainRepo, validateGuide, buildFallbackGuide, parseJsonObject, buildUserPrompt, SYSTEM_PROMPT };
