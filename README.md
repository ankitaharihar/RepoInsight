# RepoInsight ..

**Understand any GitHub repo in minutes, and see any GitHub profile at a glance.**

🔗 **Live:** [repoinsight-analysis.netlify.app](https://repoinsight-analysis.netlify.app)

Many READMEs don't say how to actually run the project. RepoInsight reads a repository's real files (package.json, requirements.txt, .env.example, Dockerfile, Makefile…) and turns them into a step-by-step setup guide. An AI explains the steps in plain English, but every command it suggests is checked against the repo's files first.

---

## Features

### 📘 Repo Guide: "How do I run this?"
Paste any public repo link (`https://github.com/owner/repo` or `owner/repo`) and get:

- **What it is and who it's for**, in plain language
- **Setup steps you can copy**: clone, install, configure, run. Each step shows the file it came from (📄 `package.json → scripts.dev`)
- **Environment variables**: what each one is for and where to get it
- **Project map**: what each top-level folder does
- **What the repo is missing**: no license, no tests, no run command, unclear setup
- **Ideas for a first contribution**

It works on small projects and on large ones: a 32,000-file monorepo, Python and Node.js projects, Docker-only repos, and documentation-only repos (no fake install steps for a list of links).

### 👤 Profile Dashboard
Search any GitHub user (username or profile link) to see:

- Profile stats, top repositories, language breakdown
- Activity trend and a skill radar (activity, docs, collaboration, stars)
- Short insights about the profile
- A **📘 Explain this repo** button on every repo card

---

## How Repo Guide avoids AI mistakes

LLMs are good at explaining, but they invent commands and settings. So the AI never decides *what* the steps are. Code does that, and the AI only explains.

```mermaid
flowchart LR
    A[Repo link] --> B[Fetch repo<br/>4 GitHub API calls]
    B --> C[Extract facts with code<br/>scripts, deps, env vars, Docker]
    C --> D[Quick guide<br/>~2 seconds, no AI]
    C --> E[LLM explains<br/>only these facts]
    E --> F[Validate against facts]
    F --> G[AI guide<br/>cached 24h in MongoDB]
    F -. AI fails or is too slow .-> D
```

1. **Fetch:** repo info, latest commit, file tree and README through the GitHub API (4 calls). Key files are read from `raw.githubusercontent.com`.
2. **Extract facts (no AI):** run commands from `package.json` scripts, Python entry points, env variable *names* (never values), Docker and Makefile targets, tests, CI, license. Every fact remembers its source file.
3. **Quick guide:** shown in about 2 seconds, built only from these facts.
4. **Explain:** an LLM (through [OpenRouter](https://openrouter.ai)) writes the friendly version from the facts.
5. **Validate:** a command the files don't support is marked **unverified**, invented env variables and folders are removed, and the "missing" list comes from the facts. If the AI reply is broken or late, you keep the facts-only guide instead of an error.
6. **Cache:** finished guides are saved per commit for 24 hours, so the same repo opens instantly and costs nothing.

### How accurate is it?

Repo Guide is tested on **18 real repos** (Python, Node, Docker, docs-only, libraries, a 32,000-file monorepo) against answers checked by hand. The fact extraction gets the run command, install command and env variables right on **18/18** (up from 9/18 before the eval found 9 bugs). Full method, numbers and scaling limits: **[docs/evals.md](docs/evals.md)**.

---

## Tech stack

| Part | Tech |
|---|---|
| Frontend | React 19, Vite, Recharts, deployed on **Netlify** |
| Backend | Node.js, Express, deployed on **Vercel** (serverless) |
| Database | MongoDB Atlas: guide cache, daily usage, users (TTL indexes clean up old data) |
| Auth | GitHub OAuth, Google OAuth, JWT |
| AI | OpenRouter (free models by default) |
| Data | GitHub REST API |
| Tests | Node's built-in test runner (`node --test`), 62 backend tests, plus [evals](docs/evals.md) on 18 real repos |

---

## Run it locally

You need **Node.js 20.19+** (or 22.12+) and **Git**.

### 1. Clone and install

```bash
git clone https://github.com/ankitaharihar/RepoInsight.git
cd RepoInsight
npm install
npm install --prefix backend
npm install --prefix frontend
```

### 2. Create the env files

**macOS / Linux**
```bash
cp backend/.env.example backend/.env
cp frontend/.env.example frontend/.env
```

**Windows (PowerShell)**
```powershell
Copy-Item backend/.env.example backend/.env
Copy-Item frontend/.env.example frontend/.env
```

Then fill in `backend/.env` (see the table below). For a quick local try, these are enough:

| Variable | Needed? | Where to get it |
|---|---|---|
| `JWT_SECRET` | Recommended (required in production) | Any long random string: `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"` |
| `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` | For "Login with GitHub" | GitHub → Settings → Developer settings → OAuth Apps → New. Callback URL: `http://localhost:5000/auth/github/callback` |
| `GITHUB_TOKEN` | Recommended | A fine-grained token with **public repositories, read-only**. Raises the GitHub limit from 60 to 5,000 requests per hour |
| `GEMINI_API_KEY`, `GEMINI_MODEL` | For AI guides (recommended) | Free key from [Google AI Studio](https://aistudio.google.com/apikey), no card needed. Tried first. Model defaults to `gemini-3.1-flash-lite` |
| `OPENROUTER_API_KEY` | Optional backup | Free key from [openrouter.ai/keys](https://openrouter.ai/keys). Without it you still get facts-only guides |
| `OPENROUTER_MODEL`, `OPENROUTER_FALLBACK_MODEL` | Optional | Model for the first AI try, and a different one for the second try. Both default to `openrouter/free` |
| `MONGO_URI` | Optional locally | MongoDB Atlas connection string. Without it, cache and quota live in memory |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Optional | Google Cloud Console → Credentials → OAuth client |
| `EMAIL_*` | Optional | SMTP settings for the welcome email |
| `REPO_GUIDE_DAILY_LIMIT`, `REPO_GUIDE_ANON_DAILY_LIMIT` | Optional | New AI guides per day for signed-in users (default 5) and for visitors without login (default 2) |

`frontend/.env` only needs `VITE_API_BASE_URL=http://localhost:5000`. Optional: `VITE_GOATCOUNTER_CODE` turns on cookie-free visitor counts with [GoatCounter](https://www.goatcounter.com).

> Never commit `.env` files. They are already in `.gitignore`.

### 3. Start

```bash
npm run dev
```

- Frontend: http://localhost:5173
- Backend: http://localhost:5000

Other scripts:

| Command | What it does |
|---|---|
| `npm run dev:backend` | Backend only |
| `npm run dev:frontend` | Frontend only |
| `npm test --prefix backend` | Run the backend tests |
| `npm run lint --prefix frontend` | Lint the frontend |
| `npm run build --prefix frontend` | Production build of the frontend |
| `npm run probe:llm --prefix backend` | Send one test request to your AI model and check the reply |
| `npm run eval --prefix backend` | Run the Repo Guide evals (add `-- --facts-only` to skip the AI) |

---

## API

Repo Guide needs a logged-in user (JWT in the `Authorization: Bearer` header). The profile routes are public.

| Method | Route | What it returns |
|---|---|---|
| GET | `/api/repo-guide?repo=owner/name` | Full guide (AI if available). Uses the daily quota unless cached |
| GET | `/api/repo-guide?repo=owner/name&mode=facts` | Quick facts-only guide. Free, no AI |
| GET | `/api/github/:username` | Profile |
| GET | `/api/github/:username/repos` | Repositories (`page`, `per_page`) |
| GET | `/api/github/:username/languages` | Language breakdown |
| GET | `/api/github/:username/activity` | Activity trend |
| GET | `/api/github/:username/insights` | Profile insights |
| GET | `/api/github/search/users?q=` | Username suggestions |
| GET | `/auth/github`, `/auth/google` | Start OAuth login |
| GET | `/auth/me` | Current user |

---

## Deployment

**Backend on Vercel.** `vercel.json` sends every request to `api/index.js`, which loads the Express app. Functions may run up to 60 seconds. Set the same variables as `backend/.env` in Vercel's project settings, with `FRONTEND_URL` and `BACKEND_URL` set to the live URLs. In MongoDB Atlas, allow Vercel to connect (Network Access).

**Frontend on Netlify.** `netlify.toml` builds from `frontend` with `npm run build` and publishes `dist`. Set `VITE_API_BASE_URL` to the Vercel backend URL.

On serverless hosts memory is not shared between requests, which is why the cache and the daily limit are stored in MongoDB.

---

## Known limitations

- **Public repos only.** Private repos are not read.
- **AI guides take 20–50 seconds** on free models. The quick guide appears first so you are not left waiting.
- **New AI guides per day:** 2 without login, 5 when signed in. Cached guides and quick guides don't count.
- **Commands and env variables are checked, the summary text is not.** The "What is this?" paragraph is the AI's own wording.
- Very large repos: only the 20,000 files closest to the root and up to 25 key files are read.
- The profile dashboard shows up to 100 repositories.

## Roadmap

- [x] Repo Guide with validated AI explanations
- [x] Daily quota and cache that work on serverless
- [x] Evals on 18 real repos ([docs/evals.md](docs/evals.md))
- [ ] **Profile Review:** a recruiter-style check of a profile (descriptions, READMEs, empty or unfinished repos)
- [ ] Demo video and `v1.0.0` release

---

## Documentation

| Doc | What's inside |
|---|---|
| [Architecture](docs/architecture.md) | How the pieces fit, the Repo Guide pipeline, why state lives in MongoDB |
| [API](docs/API.md) | Routes, request and response examples, status codes |
| [Evals](docs/evals.md) | How accuracy is measured on 18 real repos, results, scaling limits |
| [Security](docs/security.md) | Threat model, what's protected, known risks and fixes planned |
| [Troubleshooting](docs/troubleshooting.md) | Real problems we hit and how to fix them |

## Contributing

Issues and pull requests are welcome. Before opening a PR, please run:

```bash
npm test --prefix backend
npm run lint --prefix frontend
```

## License

[MIT](LICENSE)

## Author

**Ankita Harihar**: [GitHub](https://github.com/ankitaharihar) · [LinkedIn](https://www.linkedin.com/in/ankita-harihar/) · [Medium](https://medium.com/@AnkitaHarihar)
