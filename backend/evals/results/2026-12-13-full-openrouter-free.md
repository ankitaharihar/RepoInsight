# Repo Guide eval results (full)

Run on 2026-12-13 · 18 repos · model: openrouter/free

| Metric | Result |
|---|---|
| Repos fully correct | **17/18** |
| … tuning repos | 13/14 |
| … holdout repos | 4/4 |
| Checks passed | 102/103 |
| Correct run command | 93% |
| Correct install command | 100% |
| Required env variables found | 100% |
| Repo type (code vs docs) | 100% |
| Wrong "missing" warnings | 0 |
| AI answered (no fallback) | 5/18 |
| AI commands not found in repo files (marked unverified) | 0/13 (0%) |
| Env variables invented by the AI (removed) | 0/3 |
| Folders invented by the AI (removed) | 0/45 |
| AI forgot the clone step (added back) | 4 |
| Time per repo (median / slowest 10%) | 46.0s / 46.0s |

## Per repo

| Repo | Set | Kind | Result | Failed checks | Time |
|---|---|---|---|---|---|
| ankitaharihar/Satark_visionbot | tuning | Python bot (requirements.txt, .env.template) | ✅ | - | 46.0s |
| ankitaharihar/Developer-roadmap | tuning | Docs only (Markdown roadmaps) | ✅ | - | 24.2s |
| ankitaharihar/RAG-PDF-Chatbot | tuning | Streamlit app.py at root + React frontend, no run command in README | ✅ | - | 46.0s |
| ankitaharihar/RepoInsight | tuning | Node monorepo-style: root scripts, backend/.env.example | ✅ | - | 46.0s |
| sveltejs/template | tuning | Small JS app, no license file | ✅ | - | 38.1s |
| expressjs/express | tuning | Library (nothing to run, has tests) | ✅ | - | 44.0s |
| fastapi/full-stack-fastapi-template | tuning | Docker Compose full stack, bun (not npm), committed .env | ✅ | - | 46.0s |
| miguelgrinberg/microblog | tuning | Flask app run through .flaskenv (FLASK_APP) | ✅ | - | 25.8s |
| streamlit/demo-uber-nyc-pickups | tuning | Single-file Streamlit app | ✅ | - | 46.0s |
| sindresorhus/awesome | tuning | Docs only (awesome list with a CI lint script) | ✅ | - | 46.0s |
| docker/welcome-to-docker | tuning | Docker image with README run instructions | ✅ | - | 46.0s |
| gothinkster/node-express-realworld-example-app | tuning | Node + Nx, env vars documented only in the README | ❌ | run command | 45.6s |
| pallets/flask | tuning | Python library with example apps and a test .env | ✅ | - | 22.9s |
| cheaper-inference/OmniRoute | tuning | Large monorepo (32,000+ files, workspaces) | ✅ | - | 46.0s |
| streamlit/llm-examples | holdout | Streamlit app with a run command only in the README | ✅ | - | 46.0s |
| vercel/commerce | holdout | Next.js with pnpm and .env.example | ✅ | - | 46.0s |
| hagopj13/node-express-boilerplate | holdout | Express API with yarn and .env.example | ✅ | - | 46.0s |
| django/djangoproject.com | holdout | Django site (manage.py, uv, Docker Compose) | ✅ | - | 46.0s |
