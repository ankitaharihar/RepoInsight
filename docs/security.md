# Security

What RepoInsight protects, how, and what is still open. This file also covers the threat model.

## What there is to protect

| Asset | Why it matters |
|---|---|
| Server secrets: `JWT_SECRET`, OAuth client secrets, `GITHUB_TOKEN`, `OPENROUTER_API_KEY`, `MONGO_URI` | Anyone holding these can log in as any user, burn the API quotas or read the database |
| User sessions (JWT) | A stolen token lets someone use Repo Guide as that user for up to 7 days |
| Shared quotas: GitHub API and OpenRouter free requests | Abuse can make the site stop working for everyone |
| User data: GitHub/Google id, name, email, avatar | Personal data. Only used for login and a welcome email |

RepoInsight only reads **public** GitHub data. It never asks for access to private repos, and the provider's access token is used once during login and then thrown away.

## What is in place

### Login and sessions
- **Signed JWTs only.** Every protected route checks the `Authorization: Bearer` header with `jwt.verify`. An earlier version also trusted an unsigned `oauth_user` cookie, so anyone could forge a login by writing their own cookie. That path was removed, and a test checks that a forged cookie is rejected (`backend/test/auth.test.js`).
- **`JWT_SECRET` is required in production.** The server refuses to start without it. In development it falls back to a random secret and logs a warning.
- **OAuth `state` check.** A random `state` is stored in an `httpOnly` cookie before redirecting to GitHub/Google and compared on the way back, which blocks login CSRF.
- **Minimal OAuth scopes.** GitHub: `read:user user:email`. Google: `openid email profile`.
- **Tokens expire after 7 days.**

### Secrets
- `.env` files are in `.gitignore` and have never been committed (checked in the git history).
- On Vercel, secrets should be **Sensitive** variables, so they can't be read back from the dashboard. (`MONGO_URI` and `GOOGLE_CLIENT_SECRET` are still plain variables and need to be recreated as Sensitive.)
- `GITHUB_TOKEN` is a **fine-grained token with public-repo read access only**. If it leaks, it can't change anything.
- Repo Guide reads `.env` / `.env.example` files from the repos it analyses, but keeps only variable **names**. Values are dropped right away and are never cached, logged or sent to the AI (unit-tested).

### Abuse and cost
- **Daily AI quota per user** (`REPO_GUIDE_DAILY_LIMIT`, default 5), stored in MongoDB so it holds on serverless.
- **24-hour cache per commit**, so repeated requests for a popular repo cost one AI call per day.
- **Hard deadlines** on AI requests (`AbortSignal.timeout`), so a slow model can't tie up the server.
- **CORS** only allows the configured `FRONTEND_URL`.

### AI output
- The AI can't add commands that the repo's files don't support without them being marked **unverified**, and invented env variables and folders are removed (see [evals.md](evals.md)).
- AI text is rendered by React as plain text, not as HTML, so a prompt-injected reply can't inject scripts into the page.

### Database
- The app's MongoDB user should have **"Read and write to any database"**, not `atlasAdmin`. Atlas allows connections from anywhere (needed for Vercel's changing IPs), so the password and the user's limited role are what protect the data.

## Known risks and planned fixes

Being honest about what is not done yet:

| Risk | Impact | Plan |
|---|---|---|
| **JWT is passed to the frontend in the URL** (`?token=…`) after login | The token can end up in browser history or server logs | Return a short-lived one-time code instead, or put the token in the URL fragment (`#token=`), which is never sent to servers |
| **JWT is stored in `localStorage`** | Any XSS bug could read it | Move to an `httpOnly`, `Secure`, `SameSite` cookie |
| **Logout doesn't revoke the JWT** | A copied token keeps working until it expires (7 days) | Shorter expiry plus a token version per user in MongoDB |
| **No rate limit on the public profile routes** | Someone could script requests and use up the shared GitHub quota | Add `express-rate-limit` per IP |
| **No security headers** | Missing defaults like `X-Content-Type-Options` | Add `helmet` |
| **Prompt injection through a README** | A repo could try to steer the AI's summary text | Commands, variables and folders are validated; the summary text is not. It is shown as plain text, and the README sent to the AI is cut to an excerpt |

## Incidents and lessons

| What happened | What we did |
|---|---|
| A GitHub token was printed into a chat while debugging | Revoked it, created a new read-only token, and changed debug commands to show only variable names and lengths |
| A `.env` file with a token was shared in a chat | It was never in git. Rotated the token anyway (new token first, then deleted the old one, so the live site never broke) |
| The unsigned-cookie login bypass | Removed, with a regression test |

## Reporting a problem

Found a security issue? Please don't open a public issue. Email **ankitaharihar81@gmail.com** with the steps to reproduce.
