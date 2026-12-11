# Backend

Express API used by the frontend dashboard. It proxies GitHub requests and handles OAuth login (GitHub and Google) with signed JWT sessions.

## Quick Setup

1. Install dependencies:

```bash
cd backend
npm install
```

2. Run in development:

```bash
npm run dev
```

3. Production start:

```bash
npm start
```

By default the server listens on `http://localhost:5000`.

## Required Environment Variables

Create `backend/.env` with at least:

- `FRONTEND_URL` (e.g. `http://localhost:5173`)
- `BACKEND_URL` (e.g. `http://localhost:5000`)
- `GITHUB_CLIENT_ID`
- `GITHUB_CLIENT_SECRET`
- `JWT_SECRET` (required in production; the server refuses to start without it)

Optional / production:

- `MONGO_URI` (recommended in production; stores the Repo Guide cache, the daily quota and the known-users list. On Vercel, allow Vercel's IPs in Atlas Network Access)
- `GITHUB_TOKEN` (improves GitHub rate limits: 60 → 5,000 requests/hour)
- `OPENROUTER_API_KEY` (Repo Guide AI explanation; without it guides use repo files only)
- `OPENROUTER_MODEL` (default `openrouter/free`), `REPO_GUIDE_DAILY_LIMIT` (default 5)
- Email: `EMAIL_HOST`, `EMAIL_PORT`, `EMAIL_USER`, `EMAIL_PASS`, `EMAIL_FROM`, `EMAIL_SECURE`

If `MONGO_URI` is not provided (or MongoDB can't be reached), these are kept in memory. That is fine locally, but on serverless hosts like Vercel memory is lost between requests, so the daily quota would not work.

## Tests

```bash
npm test
```

Security regression tests in `test/auth.test.js` check that forged cookies and wrongly signed tokens are rejected.

## Repo Guide: how it works

`GET /api/repo-guide?repo=<url or owner/name>` explains how to set up and use any public repository.

1. **Fetch** (`repoGuide/github.js`): 4 GitHub REST calls (repo, commit SHA, file tree, README). Config files such as `package.json`, `requirements.txt`, `Dockerfile` and `.env.example` are downloaded from `raw.githubusercontent.com`, which does not use the REST rate limit.
2. **Extract facts** (`repoGuide/facts.js`, no AI): projects per folder, package manager, install/run/test commands, env variable *names* (values are never read), Docker, deploy configs, tests, CI and what is missing. Every fact records the file it came from.
3. **Explain** (`repoGuide/llm.js`): the LLM gets only the facts and a README excerpt and must return JSON.
4. **Validate**: commands not found in config files or the README are marked `verified: false`, env vars that don't exist are dropped, and the "missing" list always comes from the facts. If the model fails or no key is set, a facts-only guide is returned instead.
5. **Cache** by `owner/repo@commitSHA` for 24 hours in MongoDB (`repoGuide/store.js`, TTL index), so repeat requests are instant and don't use quota.

Speed: the frontend first calls `?mode=facts` (about 2 seconds, no AI, no quota) and shows those verified steps right away, then calls the full endpoint for the AI version. The AI part has a time budget below Vercel's 60-second limit: if a free model is too slow, the facts-only guide is returned instead of a timeout. Only a successful AI guide counts toward the daily quota.

## Main Routes (summary)

- Repo Guide: `GET /api/repo-guide?repo=owner/name` (login required, daily quota); add `&mode=facts` for the instant no-AI preview
- Auth: `/auth/github`, `/auth/google`, `/auth/me`, `/auth/logout`
- GitHub data: `/api/github/:username`, `/api/github/:username/repos`, `/api/github/:username/languages`, `/api/github/:username/insights`, `/api/github/search/users`

See the code for detailed request/response shapes.

## Deployment Notes

- Configure all required env vars on your host.
- Ensure OAuth callback URLs registered in GitHub/Google match your deployed `BACKEND_URL` + `/auth/*` callbacks.

## Troubleshooting

- If login appears successful but UI shows signed out, verify `GET /auth/me` returns the user when called with the `Authorization: Bearer <token>` header.
- For GitHub rate limits, set `GITHUB_TOKEN` on the backend host.
