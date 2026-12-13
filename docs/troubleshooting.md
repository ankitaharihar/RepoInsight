# Troubleshooting

Real problems we hit while building and running RepoInsight, and how to fix them.

## Login

### "redirect_uri is not associated with this application" (GitHub)
The callback URL in your GitHub OAuth app doesn't match the one the backend uses.

- **Locally:** create a separate OAuth app with callback `http://localhost:5000/auth/github/callback`, and put its ID and secret in `backend/.env`.
- **Production:** the callback must be `<BACKEND_URL>/auth/github/callback`. Don't put the local app's ID on Vercel, or live login breaks.

### Login works but you land back logged out
- `FRONTEND_URL` must be exactly the frontend's address, with no extra text. One real bug was `FRONTEND_URL=FRONTEND_URL=http://localhost:5173` in `.env`, which gives an "Invalid URL" error.
- Check that `JWT_SECRET` didn't change between login and the next request. Locally, without `JWT_SECRET`, every server restart logs everyone out.

### "github_state_mismatch" / "google_state_mismatch"
The `state` cookie was lost between leaving and returning. Use the same address (`localhost` vs `127.0.0.1`) for the whole flow, and allow cookies for the backend.

## Repo Guide

### "OPENROUTER_API_KEY not set" on the live site
The key is in your local `backend/.env` but not on Vercel. Add it in Vercel → Settings → Environment Variables (mark it **Sensitive**), then **Redeploy**. New variables only apply to new deployments.

### The AI guide never arrives ("did not arrive in time")
Free models can be slow. Check the backend logs (Vercel → Logs, search `[repo-guide]`):

| Log line | Meaning | Fix |
|---|---|---|
| `AI request failed … "canceled"` | The model didn't answer within the deadline | Normal for slow free models. Facts-only guide is shown. Consider fixing `OPENROUTER_MODEL` to a faster model (see [evals.md](evals.md)) |
| `finish=length chars=0` | A "reasoning" model used its whole token budget thinking and returned nothing | Already handled (low reasoning effort, 5,000 tokens). If it keeps happening, pick another model |
| `HTTP 429` | OpenRouter free limit reached (50 requests/day without credits) | Wait until tomorrow, or buy $10 of credits once (raises it to 1,000/day) |
| `HTTP 401` / `402` | Bad key, or no credits for a paid model | Check the key and the model name |

To test the AI setup quickly: `cd backend && npm run probe:llm`.

### A request takes minutes even though there is a timeout
Axios's `timeout` is an **idle** timeout: it resets whenever any byte arrives, and OpenRouter sends keep-alive bytes while a model thinks (one request took 306 s). Every AI request now also has a hard `AbortSignal.timeout` deadline. If you add new outgoing requests, give them a signal too.

### "4 guides left today" never goes down on the live site
In-memory state is lost between serverless requests. The quota must be stored in MongoDB:

1. `MONGO_URI` must be set on Vercel.
2. In Atlas → Network Access, allow `0.0.0.0/0` (Vercel's IPs change).
3. Check that the cluster isn't **paused**. Free M0 clusters pause after about 30 days without use: open Atlas and press **Resume**.

The log line `MONGO_URI is set but MongoDB is not connected` means one of these is wrong.

### A guide is missing the project's main app or says "no package.json"
Fixed bugs that caused this, in case they come back:
- Manifests over 20 KB were cut and became invalid JSON (now read up to 256 KB).
- In repos with more than 5,000 files, cutting GitHub's A–Z file list dropped root files (now the 20,000 files closest to the root are kept).

### An old guide keeps showing after a fix
Guides are cached per commit for 24 hours. Delete the documents in the `repoguidecaches` collection in Atlas (not the collection itself) to force a fresh run.

## Profile

### "Failed to fetch data" / CORS error with "Redirect is not allowed for a preflight request"
A full URL was used as the username, so the request path contained `https://` and got redirected. The Profile tab now accepts `octocat`, `@octocat` or `https://github.com/octocat`. If you call the API directly, send only the username.

### "GitHub rate limit reached"
Without `GITHUB_TOKEN`, GitHub allows 60 requests per hour, shared by everyone on the same IP. Add a fine-grained, public-read-only token as `GITHUB_TOKEN` (and on Vercel), then redeploy.

## Local development on Windows

| Problem | Fix |
|---|---|
| `&&` is not a valid statement separator | PowerShell 5.1 doesn't support `&&`. Use `cmd1; if ($?) { cmd2 }` |
| Old backend keeps answering after changes | A previous `node` process is still running: `Get-Process node \| Stop-Process -Force` |
| `git status` shows hundreds of changed lines, but nothing changed | Line endings (CRLF vs LF). `git diff --ignore-cr-at-eol` shows nothing. Run `git checkout -- <files>` and set `git config --global core.autocrlf true` |
| `git am` fails with "does not apply" | Your working tree has uncommitted changes in the same files. Commit, stash or discard them first |
