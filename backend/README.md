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

- `MONGO_URI` (optional; remembers which users already got the welcome email)
- `GITHUB_TOKEN` (improves GitHub rate limits)
- Email: `EMAIL_HOST`, `EMAIL_PORT`, `EMAIL_USER`, `EMAIL_PASS`, `EMAIL_FROM`, `EMAIL_SECURE`

If `MONGO_URI` is not provided, the list of known users is kept in memory and resets on restart.

## Tests

```bash
npm test
```

Security regression tests in `test/auth.test.js` check that forged cookies and wrongly signed tokens are rejected.

## Main Routes (summary)

- Auth: `/auth/github`, `/auth/google`, `/auth/me`, `/auth/logout`
- GitHub data: `/api/github/:username`, `/api/github/:username/repos`, `/api/github/:username/languages`, `/api/github/:username/insights`, `/api/github/search/users`

See the code for detailed request/response shapes.

## Deployment Notes

- Configure all required env vars on your host.
- Ensure OAuth callback URLs registered in GitHub/Google match your deployed `BACKEND_URL` + `/auth/*` callbacks.

## Troubleshooting

- If login appears successful but UI shows signed out, verify `GET /auth/me` returns the user when called with the `Authorization: Bearer <token>` header.
- For GitHub rate limits, set `GITHUB_TOKEN` on the backend host.
