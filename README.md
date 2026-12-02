# CivicAI

CivicAI is a standalone civic issue tracker. Citizens can register, submit a report with a photo and map location, and follow its status. Administrators can manage field worker accounts, review evidence, and update reports through resolution. Reports are stored in PostgreSQL in the Docker setup; SQLite is supported for local development.

CivicAI does not automatically send reports to an external municipal service. A connection to a municipality requires that service's API and authorization.

## Run locally

Requirements: Node.js 20+, Python 3.11+, and (optionally) PostgreSQL.

1. Copy `.env.example` to `backend/.env`. You can leave the initial admin password blank; on first startup the API generates a unique password and prints it once in its startup logs. Set `CIVICAI_ADMIN_PASSWORD` before first startup if you want to choose it yourself. Set a stable random `JWT_SECRET` for deployments; if blank, a temporary secret is generated and browser sessions expire when the API restarts.
2. Start the API in one terminal:

   ```powershell
   cd backend
   py -m venv .venv
   .\.venv\Scripts\Activate.ps1
   pip install -r requirements.txt
   uvicorn app.main:app --reload
   ```

3. Start the frontend in another terminal:

   ```powershell
   cd frontend
   npm install
   npm run dev
   ```

Open the Vite URL (usually `http://localhost:5173`). API docs are at `http://localhost:8000/docs`. Vite proxies `/api` and `/uploads` to the API.

## Accounts and staff access

Citizens create their own account from the sign-in page. Passwords must be at least 12 characters. Staff accounts cannot self-register: the initial administrator is created on first startup, and administrators create field workers from the **Field team** page.

Signed-in users can change their password from the key icon in the top bar.

Citizen registration currently does not send email verification or password reset emails. Configure an email provider and account recovery flow before opening a public service to unrestricted sign-ups.

For Docker, the generated administrator email is `admin@civicai.local` unless `CIVICAI_ADMIN_EMAIL` is set. Find the generated one-time password in the API startup output or run `docker compose logs api`. Save it securely. If you set `CIVICAI_ADMIN_PASSWORD`, use that instead.

When the new version starts against an existing CivicAI database, it removes only rows tagged as seeded sample data and removes the three old demo accounts. Reports submitted through those old accounts are kept and reassigned to the initial administrator. The PostgreSQL volume and uploaded report photos are preserved.

## AI setup

The app works without AI credentials. A rule-based fallback assigns a category, severity, and summary so reports remain usable offline.

- **Gemini:** set `GEMINI_API_KEY` and optionally `GEMINI_MODEL` (defaults to `gemini-3.8-flash`) in `backend/.env`. Reports send text and, when attached, the image to Gemini's Interactions API for structured classification and a short triage summary. Requests use `store=false`; the key stays on the server. Gemini models and request formats can change, so check the [official model list](https://ai.google.dev/gemini-api/docs/models) and [Interactions API guide](https://ai.google.dev/gemini-api/docs/interactions) when configuring a deployment.
- **YOLO:** install the optional package with `pip install -r requirements-ai.txt`, then place compatible weights at `backend/models/civicai.pt` or set `YOLO_MODEL_PATH` to a local weights file. The API loads the model only when the file exists. Default COCO weights detect general objects; reliable pothole and dumping detection requires compatible civic-issue weights. Weights are not included.
- YOLO detections are included as context for Gemini or the rule-based triage. Missing weights, optional dependencies, or provider errors fall back gracefully.

AI severity is a triage aid. Staff should review and correct classifications.

## Database and uploads

The default database is `backend/civicai.db`. Set `DATABASE_URL` to a PostgreSQL connection string to use PostgreSQL or Supabase, for example:

```text
postgresql+psycopg://USER:PASSWORD@HOST:5432/DATABASE?sslmode=require
```

Tables are created at API startup. No sample reports or demo accounts are seeded. Images are stored in `backend/uploads` locally; Docker keeps them in a named volume. Hosted deployments can use Supabase Postgres and Storage as described below.

## Docker Compose

From the project root, copy `.env.example` to `.env`, then run:

```powershell
docker compose up --build
```

The UI is at `http://localhost:8081` by default, the API is at `http://localhost:8001`, and Compose stores PostgreSQL data in a named volume. Change `CIVICAI_WEB_PORT` or `CIVICAI_API_PORT` in the root `.env` file if either host port is already in use.

## Free-tier hosted deployment

The following provider limits were checked on December 2, 2026; check the linked provider pages again before deploying because free plans can change.

1. **Frontend:** create a Render Static Site with root directory `frontend`, build command `npm ci && npm run build`, and publish directory `dist`. Set `VITE_API_URL` to the deployed API URL plus `/api`, for example `https://civicai-api.onrender.com/api`. Render lists static sites as always free in its [pricing page](https://render.com/pricing).
2. **API:** create a Render Web Service with root directory `backend`, build command `pip install -r requirements.txt`, and start command `uvicorn app.main:app --host 0.0.0.0 --port $PORT`. Set `DATABASE_URL`, `JWT_SECRET`, `CORS_ORIGINS` (the exact frontend origin), and any optional AI variables in the service environment.
3. **Database and photos:** create a Supabase project and a **public** Storage bucket named `civicai-reports`. Set `DATABASE_URL` to the Supabase Postgres connection string using the `postgresql+psycopg://` SQLAlchemy driver prefix. Set `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, and `SUPABASE_STORAGE_BUCKET=civicai-reports` on the API only. The service key must stay private. The app sends photos to this bucket when these settings are present; otherwise it stores them on the API's local filesystem.

Supabase Free currently includes 500 MB of database space, 1 GB of file storage, and pauses projects after a week of inactivity; see its [current limits](https://supabase.com/pricing). Render Free web services spin down after 15 minutes without traffic and take about a minute to wake. Their filesystem is ephemeral, so SQLite files and local uploads are lost after a restart or spin-down. CivicAI therefore needs Supabase Postgres for hosted data and Supabase Storage for persistent photos on this free setup. Render documents the [free service limits](https://render.com/docs/free).

Docker Compose runs the standalone stack locally. A public deployment still needs a stable strong `JWT_SECRET`, HTTPS, persistent storage, an email verification and account recovery provider, and an operational team responsible for reviewing reports. CivicAI stores and tracks reports in its own database; it does not deliver them to a municipal system.

## Tests

From `backend`:

```powershell
pip install -r requirements-dev.txt
pytest
```

From `frontend`:

```powershell
npm run build
```

## Project layout

```text
backend/     FastAPI API, SQLAlchemy models, AI triage, and API tests
frontend/    React, TypeScript, Tailwind, Leaflet, and Vite
docker-compose.yml
```
