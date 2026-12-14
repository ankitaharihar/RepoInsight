# Repo Guide eval results (full)

Run on 2026-12-14 · 18 repos · model: liquid/lfm-3-1.7b:free

| Metric | Result |
|---|---|
| Repos fully correct | **18/18** |
| … tuning repos | 14/14 |
| … holdout repos | 4/4 |
| Checks passed | 103/103 |
| Correct run command | 100% |
| Correct install command | 100% |
| Required env variables found | 100% |
| Repo type (code vs docs) | 100% |
| Wrong "missing" warnings | 0 |
| AI answered (no fallback) | 7/18 |
| AI commands not found in repo files (marked unverified) | 0/15 (0%) |
| Env variables invented by the AI (removed) | 0/0 |
| Folders invented by the AI (removed) | 0/66 |
| AI forgot the clone step (added back) | 7 |
| AI dropped the run command (added back) | 2 |
| Time per repo (median / slowest 10%) | 38.0s / 46.0s |

## Per repo

| Repo | Set | Kind | Result | Failed checks | Time |
|---|---|---|---|---|---|
| ankitaharihar/Satark_visionbot | tuning | Python bot (requirements.txt, .env.template) | ✅ | - | 35.0s |
| ankitaharihar/Developer-roadmap | tuning | Docs only (Markdown roadmaps) | ✅ | - | 13.6s |
| ankitaharihar/RAG-PDF-Chatbot | tuning | Streamlit app.py at root + React frontend, no run command in README | ✅ | - | 21.7s |
| ankitaharihar/RepoInsight | tuning | Node monorepo-style: root scripts, backend/.env.example | ✅ | - | 46.0s |
| sveltejs/template | tuning | Small JS app, no license file | ✅ | - | 46.0s |
| expressjs/express | tuning | Library (nothing to run, has tests) | ✅ | - | 21.5s |
| fastapi/full-stack-fastapi-template | tuning | Docker Compose full stack, bun (not npm), committed .env | ✅ | - | 41.1s |
| miguelgrinberg/microblog | tuning | Flask app run through .flaskenv (FLASK_APP) | ✅ | - | 3.5s |
| streamlit/demo-uber-nyc-pickups | tuning | Single-file Streamlit app | ✅ | - | 19.4s |
| sindresorhus/awesome | tuning | Docs only (awesome list with a CI lint script) | ✅ | - | 16.6s |
| docker/welcome-to-docker | tuning | Docker image with README run instructions | ✅ | - | 22.7s |
| gothinkster/node-express-realworld-example-app | tuning | Node + Nx, env vars documented only in the README | ✅ | - | 45.6s |
| pallets/flask | tuning | Python library with example apps and a test .env | ✅ | - | 28.5s |
| cheaper-inference/OmniRoute | tuning | Large monorepo (32,000+ files, workspaces) | ✅ | - | 46.0s |
| streamlit/llm-examples | holdout | Streamlit app with a run command only in the README | ✅ | - | 46.0s |
| vercel/commerce | holdout | Next.js with pnpm and .env.example | ✅ | - | 41.0s |
| hagopj13/node-express-boilerplate | holdout | Express API with yarn and .env.example | ✅ | - | 41.9s |
| django/djangoproject.com | holdout | Django site (manage.py, uv, Docker Compose) | ✅ | - | 41.3s |
