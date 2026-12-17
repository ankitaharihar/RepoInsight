# Architecture

How RepoInsight is put together and why it is built this way.

## The big picture

```mermaid
flowchart LR
    U[Browser] -->|React app| N[Netlify<br/>frontend]
    U -->|API calls + JWT| V[Vercel<br/>Express backend]
    V -->|REST API, 4 calls per repo| G[GitHub API]
    V -->|file contents| R[raw.githubusercontent.com]
    V -->|explain facts| O[Gemini free tier<br/>OpenRouter backup]
    V -->|cache, quota, users| M[(MongoDB Atlas)]
    V -->|OAuth| A[GitHub / Google login]
```

| Part | Where it runs | What it does |
|---|---|---|
| Frontend (`frontend/`) | Netlify | React 19 + Vite. Profile dashboard and Repo Guide pages |
| Backend (`backend/server.js`) | Vercel serverless function (`api/index.js`) | Login, GitHub data, Repo Guide |
| Repo Guide (`backend/repoGuide/`) | Inside the backend | Reads a repo and builds the setup guide |
| Database | MongoDB Atlas (free tier) | Guide cache, daily usage, known users |
| AI | Gemini API free tier, OpenRouter as backup | Turns verified facts into friendly text |

## Repo Guide pipeline

The core idea: **code decides what is true, the AI only explains it.**

| Step | File | What happens |
|---|---|---|
| 1. Parse input | `repoGuide/github.js` → `parseRepoInput` | Accepts `owner/repo` or any GitHub URL |
| 2. Fetch | `repoGuide/github.js` → `fetchRepoSnapshot` | 4 GitHub API calls: repo info, latest commit, file tree, README. Up to 25 key files (package.json, requirements.txt, .env.example, Dockerfile…) are read from raw.githubusercontent.com |
| 3. Extract facts | `repoGuide/facts.js` → `extractFacts` | Pure code, no AI. Finds projects, install and run commands, env variable **names**, Docker, tests, CI, license, docs-only repos. Every fact keeps its source file |
| 4. Quick guide | `repoGuide/llm.js` → `buildFallbackGuide` | A complete guide from the facts alone, in about 2 seconds |
| 5. Explain | `repoGuide/llm.js` → `explainRepo` | Sends the facts and a README excerpt to the LLM, with a strict JSON format |
| 6. Validate | `repoGuide/llm.js` → `validateGuide` | Marks commands the facts don't support as **unverified**, removes invented env variables and folders, puts back a missing clone or run step |
| 7. Cache | `repoGuide/store.js` | Saves the AI guide per `owner/repo@commit` for 24 hours |

If the AI is slow, returns broken JSON or hits a rate limit, the user gets the facts-only guide from step 4 instead of an error.

### Two requests per guide

The frontend asks twice:

1. `GET /api/repo-guide?repo=…&mode=facts`: steps 1–4 only. Fast, free, no quota. Shown right away.
2. `GET /api/repo-guide?repo=…`: the full pipeline. Replaces the quick guide when it arrives.

The first request saves what it read from GitHub for 10 minutes (`prep:` key in the cache), so the second one does not download the repo again. That matters for large repos and leaves more of the time budget for the AI.

### Time budget

Vercel stops a function after 60 seconds. The AI step gets a total budget of 48 seconds, and each AI request has a **hard deadline** (`AbortSignal.timeout`). A second AI attempt only starts if at least 12 seconds are left.

## Why state lives in MongoDB

On Vercel, each request can run in a fresh instance, so anything kept in memory is lost. The daily quota and the cache are stored in MongoDB:

| Collection | Key | Holds | Expires |
|---|---|---|---|
| `repoguidecaches` | `owner/repo@sha` or `prep:owner/repo` | Finished guide, or the quick-guide snapshot | 24 hours (TTL index) |
| `repoguideusages` | `userId:YYYY-MM-DD` | Number of new AI guides that day | 2 days (TTL index) |
| `knownusers` | user id | That a user has logged in before (for the welcome email) | Never |

If MongoDB is not configured or not reachable, `store.js` falls back to memory and logs a warning once. That is fine for local development but means the quota does not work on serverless.

## Login flow

```mermaid
sequenceDiagram
    participant B as Browser
    participant S as Backend
    participant P as GitHub / Google
    B->>S: GET /auth/github
    S->>B: Set state cookie, redirect to provider
    B->>P: User approves
    P->>S: /auth/github/callback?code&state
    S->>S: Check state, exchange code, read profile
    S->>B: Redirect to frontend with a signed JWT (7 days)
    B->>S: API calls with Authorization: Bearer <JWT>
```

Only the signed JWT is trusted. The provider's access token is used once to read the profile and is not stored. See [security.md](security.md).

## Folder map

```
api/index.js             Vercel entry point, loads backend/server.js
backend/server.js        Express app: auth, profile routes, Repo Guide route
backend/repoGuide/       Repo Guide pipeline (github, facts, llm, store, index)
backend/evals/           Eval dataset, scoring and runner (npm run eval)
backend/test/            Unit and integration tests (npm test)
backend/scripts/         probe-llm.js: test the AI setup with one request
frontend/src/            React app (App.jsx, components/)
docs/                    This documentation
```
