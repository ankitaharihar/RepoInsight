# API

Base URL in production: the Vercel backend (`BACKEND_URL`). Locally: `http://localhost:5000`.

All responses are JSON. Errors look like `{ "message": "…" }`.

## Authentication

Repo Guide needs a logged-in user. Send the JWT you get after login:

```
Authorization: Bearer <token>
```

The profile routes are public.

| Method | Route | Description |
|---|---|---|
| GET | `/auth/github` | Starts GitHub login (redirects) |
| GET | `/auth/google` | Starts Google login (redirects) |
| GET | `/auth/github/callback`, `/auth/google/callback` | Provider callbacks. Redirect to the frontend with `#token=<JWT>` (URL fragment, never sent to servers) or `?login_error=…` |
| GET | `/auth/me` | The current user, from the JWT |
| POST | `/auth/logout` | Clears the login cookies. The frontend also deletes its stored token |

---

## Repo Guide

### `GET /api/repo-guide`

Works without login. A `Authorization: Bearer <JWT>` header is optional and raises the daily AI limit from 2 to 5.

| Query | Required | Description |
|---|---|---|
| `repo` | yes | `owner/name` or any GitHub URL to the repo |
| `mode` | no | `facts`: the quick guide without AI. Free, doesn't use the quota |

**Example**

```bash
curl \
  "http://localhost:5000/api/repo-guide?repo=ankitaharihar/Satark_visionbot"
```

**Response (shortened)**

```json
{
  "repo": "ankitaharihar/Satark_visionbot",
  "sha": "a1b2c3…",
  "url": "https://github.com/ankitaharihar/Satark_visionbot",
  "stars": 1,
  "license": "MIT",
  "generatedBy": "ai",
  "model": "nvidia/nemotron-3.5-super-vl:free",
  "warning": null,
  "cached": false,
  "preview": false,
  "usage": { "used": 1, "limit": 5 },
  "guide": {
    "summary": "A Telegram bot that checks links for phishing…",
    "audience": "Developers interested in security bots…",
    "techStack": ["Python", "Flask", "Hugging Face Transformers", "PyTorch"],
    "setupSteps": [
      {
        "title": "Clone the repository",
        "source": "GitHub",
        "note": "",
        "commands": [
          { "command": "git clone https://github.com/ankitaharihar/Satark_visionbot.git", "verified": true },
          { "command": "cd Satark_visionbot", "verified": true }
        ]
      }
    ],
    "envVars": [
      { "name": "TELEGRAM_TOKEN", "purpose": "…", "whereToGet": "…", "source": ".env.template" }
    ],
    "structure": [{ "path": "bot", "purpose": "Telegram bot entry point" }],
    "howToUse": ["Send /start to your bot"],
    "firstContribution": ["Add a CI workflow"],
    "openQuestions": ["How do you run the web app?"],
    "missing": ["No CI workflow (.github/workflows)"],
    "checks": { "aiCommands": 6, "unverifiedCommands": 0, "inventedEnvVars": 0, "cloneAdded": false, "runAdded": false }
  },
  "facts": { "stack": ["…"], "projects": [{ "dir": ".", "kind": "python" }], "fileCount": 25, "repoType": "code" },
  "generatedAt": "2026-12-13T09:56:08.983Z"
}
```

| Field | Meaning |
|---|---|
| `generatedBy` | `ai`, or `facts-only` when the AI was skipped or failed |
| `warning` | Why the AI was skipped (too slow, rate limit…), or `null` |
| `cached` | `true` if this came from the 24-hour cache (free, instant) |
| `preview` | `true` for a `mode=facts` response |
| `usage` | `{ used, limit, signedIn }`: new AI guides used today, the daily limit, and whether the caller is signed in |
| `commands[].verified` | `false` means the repo's files don't support this command. The UI shows it as "unverified" |
| `source` | The file a step or variable came from |
| `guide.checks` | What the validator corrected in the AI answer. Used by the evals |

**Status codes**

| Code | When |
|---|---|
| 200 | Guide returned (AI or facts-only) |
| 400 | `repo` is missing or not a GitHub repo |
| 404 | Repo not found or private |
| 422 | Repo is empty |
| 429 | Daily AI limit used up (`loginRequired: true` when signing in would give more), too many requests per minute from one IP, or GitHub rate limit reached |
| 502 | GitHub could not be read |

---

## Profile

| Method | Route | Description |
|---|---|---|
| GET | `/api/github/:username` | Profile (name, bio, followers, repo count…) |
| GET | `/api/github/:username/repos?page=1&per_page=100` | Public repositories |
| GET | `/api/github/:username/languages` | Language breakdown across repos |
| GET | `/api/github/:username/activity` | Activity trend |
| GET | `/api/github/:username/insights` | Short insights about the profile |
| GET | `/api/github/search/users?q=` | Username suggestions while typing |

GitHub errors (404 for unknown users, 403/429 for rate limits) are passed through with GitHub's message.
