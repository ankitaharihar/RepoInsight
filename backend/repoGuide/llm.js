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
6. If the README offers several ways to install or start the same thing (npm / yarn / pnpm / bun, "npm run dev" / "yarn dev" / "pnpm dev" / "bun dev", brew / winget / choco / curl, pip / poetry / uv), pick ONE: the one that matches the project's packageManager in FACTS, otherwise the first one. Mention the others in that step's "note". Never list alternatives as commands to run one after another.
6b. Put only runnable commands in "commands". Platform labels or explanations go in "note", not as "# comment" commands.
7. A project's runScriptBody shows what its run script really does. If the root script already starts several parts together (for example with concurrently), say so in that step's "note" and don't ask about it in "open_questions".
7b. If the README offers the finished app through a package manager or a download (winget, brew, choco, scoop, releases page), that is a separate path from building it. Give it as its own first step for people who just want to use it, then the clone and build steps for people who want to change the code. If the README does not say how to build, ask in "open_questions".
8. If repoType is "docs", the repo has no code to run: give one step that says where to start reading, with no commands, and suggest documentation or content improvements (not tests or CI).
9. Reply with ONE JSON object and nothing else, matching this shape:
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

// Installers that do the same job. Two of them in one step are alternatives, not steps to run in a row.
const INSTALLERS = [
  [/^npm (i|install|ci)\b/, "npm"],
  [/^pnpm (i|install|add)\b/, "pnpm"],
  [/^yarn( (install|add)\b|$)/, "yarn"],
  [/^bun (i|install|add)\b/, "bun"],
  [/^(sudo )?(apt|apt-get) install\b/, "apt"],
  [/^brew install\b/, "brew"],
  [/^winget install\b/, "winget"],
  [/^choco install\b/, "choco"],
  [/^scoop install\b/, "scoop"],
  [/^(curl|wget)\b.*\|\s*(sudo )?(ba|z)?sh\b/, "script"],
  [/^(iwr|irm|invoke-webrequest|invoke-restmethod)\b.*\|\s*iex\b/i, "script"],
  [/^corepack (enable|prepare)\b/, "corepack"],
  [/^pipx install\b/, "pipx"],
  [/^(python3? -m )?pip3? install\b/, "pip"],
  [/^poetry install\b/, "poetry"],
  [/^uv (sync|pip install|add)\b/, "uv"],
  [/^pipenv install\b/, "pipenv"],
  [/^conda (install|env create)\b/, "conda"],
];
// "npm run dev", "yarn dev", "pnpm dev" and "bun dev" run the same script: return "dev".
const SCRIPT_RUNNERS = /^(?:npm run|npm|pnpm run|pnpm|yarn run|yarn|bun run|bun)\s+([\w:.-]+)$/;
const RESERVED = new Set(["install", "i", "ci", "add", "remove", "init", "create", "exec", "dlx", "x", "link", "publish", "test", "update", "upgrade"]);
const scriptOf = (command) => {
  const c = String(command || "").trim().toLowerCase().replace(/\s+/g, " ");
  const m = c.match(SCRIPT_RUNNERS);
  if (!m || RESERVED.has(m[1])) return null;
  // Plain "npm dev" is not valid npm, but "npm start" / "npm test" are, so only treat those as npm.
  if (/^npm [\w:.-]+$/.test(c) && !["start", "stop", "restart"].includes(m[1])) return null;
  return m[1];
};
const runnerOf = (command) => String(command || "").trim().toLowerCase().split(/\s+/)[0];

const installerOf = (command) => {
  const c = String(command || "").trim().toLowerCase();
  const hit = INSTALLERS.find(([re]) => re.test(c));
  return hit ? hit[1] : null;
};

/**
 * If one step lists the same install with different tools (npm, yarn, pnpm and bun), keep one:
 * the project's own package manager when it is among them, otherwise the first. The others move
 * to the step's note as "Other ways". Returns how many commands were moved.
 */
function collapseInstallAlternatives(step, preferred = []) {
  const moved = [];
  const pick = (group, toolOf) => {
    const tools = new Set(group.map((c) => toolOf(c.command)));
    if (tools.size < 2) return;
    const keep = group.find((c) => preferred.includes(toolOf(c.command))) || group[0];
    const keepTool = toolOf(keep.command);
    moved.push(...group.filter((c) => toolOf(c.command) !== keepTool));
  };

  const live = step.commands.filter((c) => !c.comment);
  // 1. The same install done with different tools.
  pick(live.filter((c) => installerOf(c.command)), installerOf);
  // 2. The same script started with different package managers ("npm run dev" / "yarn dev" / ...).
  const byScript = new Map();
  for (const c of live) {
    const name = scriptOf(c.command);
    if (name) byScript.set(name, [...(byScript.get(name) || []), c]);
  }
  for (const group of byScript.values()) pick(group, runnerOf);

  if (!moved.length) return 0;
  step.commands = step.commands.filter((c) => !moved.includes(c));
  const others = `Other ways: ${moved.map((c) => c.command).join(" · ")}`;
  step.note = step.note ? `${step.note} ${others}` : others;
  return moved.length;
}

// Package managers that install a finished app for the user (not a dependency for building it).
const APP_INSTALL = /^(winget|choco|scoop|snap|flatpak|brew)\s+install\b/i;
const squash = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]/g, "");

/** True when the command installs this repo's own released app, e.g. "winget install --id=beeradmoore.dlss-swapper". */
function installsThisApp(command, repo) {
  const name = squash(String(repo || "").split("/")[1]);
  if (name.length < 3 || !APP_INSTALL.test(String(command || "").trim())) return false;
  return squash(String(command).replace(APP_INSTALL, "")).includes(name);
}

/**
 * A README that says "winget install my-app" offers a ready app, while cloning is for people who
 * want to change the code. Shown one after the other, a beginner clones and then installs, and
 * never learns how to build. Split them: "Use it" first, then "Build from source".
 * Returns true when the steps were split.
 */
function splitUseAndBuild(steps, facts) {
  const appIdx = steps.findIndex((step) => step.commands.some((c) => !c.comment && installsThisApp(c.command, facts.repo)));
  if (appIdx === -1) return false;

  const [appStep] = steps.splice(appIdx, 1);
  appStep.title = `Just want to use it? ${appStep.title}`;
  appStep.note = ["Nothing to clone or build for this.", appStep.note].filter(Boolean).join(" ");

  const isClone = (step) => step.commands.some((c) => /^git clone\b/.test(c.command));
  const cloneStep = steps.find(isClone);
  if (cloneStep) cloneStep.title = "Want to change the code? Build from source: clone the repository";

  // The model often stops after the clone. Tell the user how to build instead of leaving them there.
  const afterClone = steps.filter((step) => !isClone(step));
  if (cloneStep && afterClone.length === 0) {
    const solution = facts.structure.find((s) => s.type === "file" && /\.sln$/i.test(s.path));
    steps.push({
      title: "Build it",
      source: solution ? solution.path : "file tree",
      note: solution
        ? `Open ${solution.path} in Visual Studio and choose Build > Build Solution. The README does not list the exact build steps, so check the docs folder or CONTRIBUTING file if it fails.`
        : "The README does not say how to build it from source. Check the docs folder or CONTRIBUTING file.",
      commands: [],
    });
  }
  steps.unshift(appStep);
  return true;
}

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
  // A README that offers npm, yarn, pnpm and bun should not become four steps to run.
  const preferredTools = facts.projects.map((p) => p.packageManager).filter(Boolean);
  const alternativesMoved = setupSteps.reduce((n, step) => n + collapseInstallAlternatives(step, preferredTools), 0);
  const finalSteps = setupSteps.length > 0 ? [...setupSteps] : fallbackSteps;
  // Every guide starts with cloning; models sometimes skip it.
  const cloneAdded = !finalSteps.some((step) => step.commands.some((c) => /^git clone\b/.test(c.command)));
  if (cloneAdded) finalSteps.unshift(fallbackSteps[0]);
  // The model may also drop the command that starts the project (seen in the evals:
  // gothinkster/node-express-realworld-example-app lost `npm start`). Put the main
  // project's run step back if none of its commands survived.
  // A command shown as "cd backend && npm run dev" counts as showing "npm run dev".
  const norm = (c) => c.trim().replace(/\s+/g, " ").toLowerCase();
  const shown = new Set(finalSteps.flatMap((step) => step.commands.flatMap((c) => [norm(c.command), ...c.command.split("&&").map(norm)])));
  const runSteps = fallbackSteps.filter((step) => step.title.startsWith("Run ") && step.commands.length);
  const factRun = runSteps[0];
  // Only add it back if the model showed no way at all to start the project.
  const runShown = runSteps.some((step) => step.commands.some((c) => !/^cd /.test(c.command) && shown.has(norm(c.command))));
  const runAdded = Boolean(factRun) && setupSteps.length > 0 && !runShown;
  if (runAdded) finalSteps.push(factRun);
  // "winget install this-app" next to "git clone" are two different paths, not two steps in a row.
  const useAndBuildSplit = splitUseAndBuild(finalSteps, facts);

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
    alternativesMoved,
    useAndBuildSplit,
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
// Free, fast first choice: Google's Gemini API free tier, through its
// OpenAI-compatible endpoint. OpenRouter's free models are the backup.
const GEMINI_URL = "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions";

function planAttempts({ geminiApiKey, geminiModel, apiKey, model, fallbackModel }) {
  const attempts = [];
  if (geminiApiKey) attempts.push({ provider: "gemini", url: GEMINI_URL, key: geminiApiKey, model: geminiModel });
  if (apiKey) {
    attempts.push({ provider: "openrouter", url: OPENROUTER_URL, key: apiKey, model });
    attempts.push({ provider: "openrouter", url: OPENROUTER_URL, key: apiKey, model: fallbackModel });
  }
  return attempts.slice(0, 2);
}

function requestBody(attempt, messages) {
  const body = { model: attempt.model, messages, temperature: 0.2, max_tokens: 5000 };
  if (attempt.provider === "gemini") {
    // Gemini 3 models can't switch thinking off; "low" keeps it short.
    body.reasoning_effort = "low";
    return body;
  }
  // Reasoning ("thinking") models share max_tokens with the answer. Free models have
  // spent all of it thinking and replied with nothing (finish=length, 0 chars), so ask
  // for the smallest thinking budget and leave room for the JSON.
  body.reasoning = { effort: "minimal", exclude: true };
  body.response_format = { type: "json_object" };
  return body;
}

async function explainRepo(
  facts,
  readme,
  {
    geminiApiKey = process.env.GEMINI_API_KEY,
    geminiModel = process.env.GEMINI_MODEL || "gemini-3.1-flash-lite",
    apiKey = process.env.OPENROUTER_API_KEY,
    model = process.env.OPENROUTER_MODEL || "openrouter/free",
    // Second try uses a different model, so one model's bad day doesn't sink both attempts.
    fallbackModel = process.env.OPENROUTER_FALLBACK_MODEL || "openrouter/free",
    http = axios,
    deadline = Date.now() + 50000,
  } = {}
) {
  const attempts = planAttempts({ geminiApiKey, geminiModel, apiKey, model, fallbackModel });
  if (attempts.length === 0) {
    return { guide: buildFallbackGuide(facts), source: "facts-only", warning: "AI explanation is off (no GEMINI_API_KEY or OPENROUTER_API_KEY set)." };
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

  let lastFailure = null;
  for (let i = 0; i < attempts.length; i += 1) {
    const attempt = attempts[i];
    const n = i + 1;
    const next = attempts[i + 1];
    // Free models can be slow. Never start an attempt that can't finish before
    // the serverless time limit, otherwise the user gets no answer at all.
    const remaining = deadline - Date.now();
    if (remaining < 12000) {
      console.warn(`[repo-guide] skipping AI attempt ${n}: only ${remaining}ms left`);
      return slowFallback;
    }
    // Leave time for a second provider when there is one.
    const budget = next && next.provider !== attempt.provider ? Math.min(25000, remaining - 14000) : Math.min(45000, remaining - 2000);
    try {
      const { data } = await http.post(attempt.url, requestBody(attempt, messages), {
        headers: {
          Authorization: `Bearer ${attempt.key}`,
          "Content-Type": "application/json",
          "X-Title": "RepoInsight",
        },
        // `timeout` alone only fires when the connection goes silent. OpenRouter sends
        // small "processing" keep-alives while a model thinks, which reset it (a free
        // model once took 306 s). The abort signal is a hard deadline.
        timeout: budget,
        signal: AbortSignal.timeout(budget),
      });
      const choice = data?.choices?.[0];
      const reply = choice?.message?.content;
      const parsed = parseJsonObject(reply);
      const guide = validateGuide(parsed, facts, readme);
      if (guide) return { guide, source: "ai", model: data?.model || attempt.model };
      lastFailure = "invalid";
      // Visible in the server log so a bad reply can be diagnosed instead of guessed.
      console.warn(
        `[repo-guide] AI reply rejected (attempt ${n}, ${attempt.provider}): model=${data?.model || attempt.model} finish=${choice?.finish_reason} ` +
          `chars=${String(reply || "").length} reason=${!reply ? (choice?.finish_reason === "length" ? "model used its whole token budget before answering" : "empty reply") : !parsed ? "not valid JSON" : "missing summary"} ` +
          `start=${JSON.stringify(String(reply || "").slice(0, 160))}`
      );
    } catch (error) {
      const status = error.response?.status;
      const detail = error.response?.data?.error?.message || error.response?.data?.[0]?.error?.message || error.message;
      console.warn(`[repo-guide] AI request failed (attempt ${n}, ${attempt.provider}, model=${attempt.model}): HTTP ${status || "-"} ${JSON.stringify(detail).slice(0, 200)}`);
      const timedOut = error.code === "ECONNABORTED" || error.code === "ERR_CANCELED";
      // Retrying the same provider after a timeout, rate limit, bad key or no credits only
      // wastes time. A different provider is still worth a try.
      const canSwitch = next && next.provider !== attempt.provider;
      if (timedOut) {
        if (canSwitch) { lastFailure = "slow"; continue; }
        return slowFallback;
      }
      if ([401, 402, 403, 429].includes(status)) {
        if (canSwitch) { lastFailure = status; continue; }
        return {
          guide: buildFallbackGuide(facts),
          source: "facts-only",
          warning:
            status === 429
              ? "The free AI limit was reached for now, so only verified facts from the repo files are shown. Try again later."
              : `AI explanation unavailable right now (HTTP ${status}). Showing facts from the repo files.`,
        };
      }
      lastFailure = status || "error";
    }
  }

  if (lastFailure === "slow") return slowFallback;
  if (lastFailure === "invalid") {
    return {
      guide: buildFallbackGuide(facts),
      source: "facts-only",
      warning: "The AI reply could not be verified against the repo files, so only verified facts are shown.",
    };
  }
  return {
    guide: buildFallbackGuide(facts),
    source: "facts-only",
    warning: `AI explanation unavailable right now${typeof lastFailure === "number" ? ` (HTTP ${lastFailure})` : ""}. Showing facts from the repo files.`,
  };
}

module.exports = { collapseInstallAlternatives, installsThisApp, splitUseAndBuild, explainRepo, validateGuide, buildFallbackGuide, parseJsonObject, buildUserPrompt, SYSTEM_PROMPT };
