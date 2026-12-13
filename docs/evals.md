# Repo Guide evals

How we measure whether Repo Guide gives correct setup steps, how often the AI makes things up, and where the system's limits are.

**Run them yourself:**

```bash
cd backend
npm run eval -- --facts-only   # fact extraction only: free, no AI
npm run eval                   # full pipeline with the AI (about 1–2 OpenRouter requests per repo)
npm run eval -- --only flask   # one repo
```

Results are written to `backend/evals/results/facts-only.md` and `backend/evals/results/full.md`.

---

## 1. Test set

`backend/evals/dataset.json` holds **18 public repos**, chosen to cover the shapes Repo Guide has to handle:

| Shape | Examples |
|---|---|
| Python apps | Telegram bot, Flask app started through `.flaskenv`, Streamlit apps, Django site |
| Node apps | Svelte template, Express API with yarn, Next.js with pnpm, Nx project |
| Full stack / Docker | FastAPI + React template on Docker Compose with bun, Docker image with README run steps |
| Libraries | Express, Flask (nothing to "run", but tests and examples) |
| Docs only | A roadmap repo and an awesome list |
| Large monorepo | OmniRoute: 32,000+ files with npm workspaces |
| Our own repos | Satark Vision, RAG PDF Chatbot, RepoInsight |

For every repo, the expected answer was written **by reading the repo's files by hand**, not by copying what the tool printed. For example:

```json
{
  "repo": "miguelgrinberg/microblog",
  "kind": "Flask app run through .flaskenv (FLASK_APP)",
  "expect": { "repoType": "code", "run": ["flask run"], "install": ["pip install -r requirements.txt"] }
}
```

The repos are split into two groups:

- **tuning (14 repos):** used while finding and fixing bugs.
- **holdout (4 repos):** added *after* the fixes, to check that the fixes work on repos the code was never tuned on. Without this, a perfect score could just mean the code was fitted to the test set.

## 2. What is checked

| Check | Question it answers |
|---|---|
| Run command | Does the guide contain the command that actually starts the project? |
| Install command | Right package manager (npm, yarn, pnpm, bun, pip, uv)? |
| Env variables | Are the variables the project needs listed? |
| Repo type | Is a docs-only repo recognised as docs (so it gets no fake install steps)? |
| "Missing" warnings | Are the warnings true? (for example, no "no tests" warning on a repo that has tests) |
| Forbidden output | No wrong commands (for example, `npm install` in a bun project) and no steps for example apps |
| Clone first, no empty steps | Every guide starts with `git clone` and has no blank step |

The AI run also records what the **validator** had to fix in each raw AI answer:

| Counter | Meaning |
|---|---|
| Unverified commands | AI commands that don't appear in the repo's config files or README. They are shown with an "unverified" label |
| Invented env variables | Variables the AI listed that the repo doesn't have. They are removed |
| Invented folders | Folders in the AI's project map that don't exist. They are removed |
| Clone step added | The AI forgot `git clone` and the validator put it back |
| Fallbacks | The AI reply was missing, broken or too slow, so the facts-only guide was shown |

These counters measure the AI's raw hallucination rate. What users see has already been cleaned up by the validator.

## 3. Results: fact extraction

Fact extraction is the layer the AI is not allowed to override, so it is tested on its own first.

| | Before the eval fixes | After |
|---|---|---|
| Repos fully correct: tuning set | 6/14 | **14/14** |
| Repos fully correct: holdout set | 3/4 | **4/4** (3/4 on the first try, see below) |
| **Repos fully correct: all 18** | **9/18** | **18/18** |
| Correct run command | 64% | 100% |
| Required env variables found | 63% | 100% |
| Repo type (code vs docs) | 94% | 100% |
| Wrong "missing" warnings | 3 | 0 |

*Measured on Dec 13, 2026 on local clones of the repos, with the same extraction code the app uses. "Before" is the code at commit `ee06979`.*

The holdout set was checked after the tuning fixes: 3 of 4 repos were right on the first try. The miss (a `streamlit run` command written only in the README) was then fixed, so the holdout score after that fix is no longer a clean holdout result. The honest generalisation number is **3/4**.

### Bugs the eval found

Before the eval, every one of these looked fine on the repos we had tried by hand.

| Repo | Bug | Fix |
|---|---|---|
| fastapi/full-stack-fastapi-template | `bun.lock` (bun's newer text lockfile) not recognised, so the guide said `npm install` | Detect `bun.lock` as well as `bun.lockb` |
| miguelgrinberg/microblog | Flask app started with `flask run` (set in `.flaskenv`): no run command found | Read `.flaskenv` |
| streamlit/demo-uber-nyc-pickups, RAG-PDF-Chatbot | Streamlit apps have to be started with `streamlit run`, not `python` | Detect Streamlit apps |
| streamlit/llm-examples *(holdout)* | README says `streamlit run Chatbot.py`, but only `python file.py` was read from READMEs | Also read `streamlit run`, `uvicorn` and `gunicorn` commands from the README |
| sindresorhus/awesome | A link list with one CI shell script counted as "code", so it got "no tests / no dependencies" warnings | Ignore `.github/` scripts when deciding code vs docs |
| pallets/flask | `tests/test_apps/.env` reported as a leaked secret, and example apps shown as install steps | Skip test, example and docs folders |
| gothinkster/node-express-realworld-example-app | Env variables documented only in the README were missed | Read `NAME=` lines from README code blocks |
| fastapi/full-stack-fastapi-template | Env variables in a committed `.env` (no example file) were missed | Read variable **names** from a root `.env`; values are dropped immediately |
| docker/welcome-to-docker | Only `docker build`, no `docker run` | Use the README's own `docker run` line |

Each fix has a unit test named after the repo that exposed it (`backend/test/evals.test.js`).

## 4. Results: AI explanation

> **To fill in:** run `npm run eval` with your OpenRouter key and copy the numbers from `backend/evals/results/full.md` here.

| Metric | Result |
|---|---|
| AI answered (no fallback) | |
| AI commands marked unverified | |
| Env variables invented by the AI | |
| Folders invented by the AI | |
| AI forgot the clone step | |
| Time per repo (median / slowest 10%) | |

Free models on OpenRouter change over time (`openrouter/free` picks one), so these numbers vary between runs. The fact-extraction results above do not depend on the model.

## 5. How far it scales

Where each limit is, and what happens when it's reached.

| Limit | Value | What breaks | What the app does |
|---|---|---|---|
| GitHub API | 5,000 requests/hour with a token (60 without) | ~1,200 new repo guides per hour (4 API calls each) | Clear "GitHub rate limit reached" message |
| OpenRouter free models | 20 requests/minute; 50/day (1,000/day after buying $10 of credits once) | About 25–50 new AI guides per day for the whole site | Facts-only guide is shown, no quota is used |
| Per-user quota | 5 new AI guides per day (`REPO_GUIDE_DAILY_LIMIT`) | Protects the shared OpenRouter limit | Cached and quick guides stay free |
| Vercel function time | 60 seconds | Slow free models | AI gets a 48-second budget, then the facts-only guide is returned |
| Repo size | 20,000 files closest to the root, 25 key files | Very deep monorepos may miss nested apps | Tested on a 32,000-file repo |
| MongoDB Atlas free tier | 512 MB | Thousands of cached guides (a few KB each); TTL deletes them after 24h | – |

**Caching changes the picture:** a guide is cached per commit for 24 hours, so a popular repo costs one AI call per day no matter how many people open it. The first real bottleneck is the OpenRouter free daily limit, and the fix is cheap: buy $10 of credits once, or set `OPENROUTER_MODEL` to a paid model.

## 6. Known gaps

- **The summary text is not checked.** Commands, env variables and folders are validated against the repo. The "What is this?" paragraph is the AI's own wording.
- **18 repos is a small test set.** It covers common shapes, not every language (no Go, Rust, Java or Ruby projects yet).
- **Repos change.** A case can start failing because the repo changed, not because the tool broke. Check the repo first.
- Ground truth was written by one person. A second reviewer would make it stronger.
