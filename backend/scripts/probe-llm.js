// Diagnostic: sends one small Repo Guide prompt to OpenRouter and shows what comes back.
// Usage (from the backend folder):  npm run probe:llm
// Prints the model, timing and the start of the reply. Never prints your API key.

const path = require("path");
require("dotenv").config({ path: path.join(__dirname, "..", ".env") });
const axios = require("axios");
const { SYSTEM_PROMPT, buildUserPrompt, parseJsonObject, validateGuide } = require("../repoGuide/llm");

const facts = {
  repo: "octo/demo",
  description: "Demo Telegram bot",
  stack: ["Python"],
  projects: [
    { dir: ".", kind: "python", commands: [{ purpose: "install", command: "pip install -r requirements.txt", source: "requirements.txt", cd: [] }] },
  ],
  envVars: [{ name: "TELEGRAM_TOKEN", source: ".env.example" }],
  structure: [{ path: "bot", type: "dir", files: 3 }],
  dockerCommands: [],
  makeTargets: null,
  deploy: [],
  tests: {},
  missing: [],
};

(async () => {
  const key = process.env.OPENROUTER_API_KEY || "";
  const model = process.env.OPENROUTER_MODEL || "openrouter/free";
  console.log(`key: ${key ? `set (${key.length} chars, starts ${key.slice(0, 6)})` : "NOT SET"} · model: ${model}`);
  if (!key) process.exit(1);

  const started = Date.now();
  try {
    const { data } = await axios.post(
      "https://openrouter.ai/api/v1/chat/completions",
      {
        model,
        messages: [
          { role: "system", content: SYSTEM_PROMPT },
          { role: "user", content: buildUserPrompt(facts, "Start the bot with `python bot/bot.py`.") },
        ],
        temperature: 0.2,
        // Same settings as repoGuide/llm.js
        max_tokens: 5000,
        reasoning: { effort: "low", exclude: true },
        response_format: { type: "json_object" },
      },
      { headers: { Authorization: `Bearer ${key}` }, timeout: 60000, signal: AbortSignal.timeout(60000) }
    );
    const choice = data.choices?.[0];
    const reply = choice?.message?.content || "";
    const parsed = parseJsonObject(reply);
    console.log(`model used: ${data.model} · finish: ${choice?.finish_reason} · ${((Date.now() - started) / 1000).toFixed(1)}s · ${reply.length} chars`);
    console.log(`valid JSON: ${Boolean(parsed)} · passes validation: ${Boolean(validateGuide(parsed, facts, "python bot/bot.py"))}`);
    console.log("reply start:", JSON.stringify(reply.slice(0, 300)));
    console.log("reply end:  ", JSON.stringify(reply.slice(-150)));
  } catch (error) {
    console.log(`request failed: HTTP ${error.response?.status || "-"}`, JSON.stringify(error.response?.data || error.message).slice(0, 400));
  }
})();
