# CivicAI

CivicAI is a multi-issue grievance tracker. Citizens can report infrastructure problems, government-service issues, cybercrime/online fraud, health and education concerns, company/consumer complaints, and other community problems. Reports can include a photo and an optional map location; the app suggests a receiving office and lets the reporter specify an exact agency or company. Administrators manage staff and review reports, evidence, triage, and status.

Office selection is an internal CivicAI routing suggestion. CivicAI does not file or send reports to a government, police, minister, company, or other external system. Real delivery requires verified contacts or an authorized API for that specific organization. For immediate danger or confidential legal/emergency reporting, use the appropriate official channel directly.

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

Citizens create their own account from the sign-in page after verifying a six-digit email code. Codes expire after 10 minutes, can be resent after 60 seconds, and allow up to five attempts. Passwords must be at least 12 characters. Staff accounts cannot self-register: the initial administrator is created on first startup, and administrators create field workers from the **Field team** page.

Citizens can list, open, view photos for, and see analytics for only their own reports. Administrators and field workers can review reports across accounts.

Signed-in users can change their password from the key icon in the top bar.

Registration requires an email delivery provider. For local development or hosting that permits SMTP, set `SMTP_HOST`, `SMTP_PORT`, `SMTP_USERNAME`, `SMTP_PASSWORD`, and `SMTP_FROM`; `SMTP_STARTTLS=true` is the default for port 587, while `SMTP_USE_SSL=true` is for implicit TLS (commonly port 465). **Render Free blocks outbound SMTP ports 25, 465, and 587**, so use an HTTPS email API there. CivicAI supports SendGrid with `SENDGRID_API_KEY` and `SENDGRID_FROM_EMAIL`, or Brevo with `BREVO_API_KEY` and `BREVO_FROM_EMAIL`. The sender address must be registered and verified with the selected provider. Until one complete provider configuration is present, sign-up returns a setup error and no account is created. Verification codes are stored as keyed hashes and are never logged. This flow does not provide password reset emails.

Cybercrime, government-service, health, consumer/company, employment, and women/child-safety reports are private to their reporter and signed-in CivicAI staff. Supabase Storage is accessed only by the backend using its server-side service key; uploaded images are returned through the authenticated CivicAI image endpoint. Private reports are not visible to other citizens. Do not submit passwords, one-time codes, card details, or information requiring emergency response.

For Docker, the generated administrator email is `admin@civicai.local` unless `CIVICAI_ADMIN_EMAIL` is set. Find the generated one-time password in the API startup output or run `docker compose logs api`. Save it securely. If you set `CIVICAI_ADMIN_PASSWORD`, use that instead.

When the new version starts against an existing CivicAI database, it removes only rows tagged as seeded sample data and removes the three old demo accounts. Reports submitted through those old accounts are kept and reassigned to the initial administrator. The PostgreSQL volume and uploaded report photos are preserved.

## AI setup

The app works without AI credentials. A rule-based fallback assigns a category, severity, and summary so reports remain usable offline.

- **Gemini:** for Docker, set `GEMINI_API_KEY` and optionally `GEMINI_MODEL` (defaults to `gemini-3.8-flash`) in the root `.env`; for local API development, use `backend/.env`. Reports send text and, when attached, the image to Gemini's Interactions API for structured classification and a short triage summary. Requests use `store=false`; the key stays on the server. Private reports stay private inside CivicAI, but their text and attached image are still sent to Gemini for analysis when the key is enabled. Check the [official model list](https://ai.google.dev/gemini-api/docs/models) and [Interactions API guide](https://ai.google.dev/gemini-api/docs/interactions) when configuring a deployment.
- **YOLO:** install the optional package with `pip install -r requirements-ai.txt`, then place compatible weights at `backend/models/civicai.pt` or set `YOLO_MODEL_PATH` to a local weights file. The API loads the model only when the file exists. Default COCO weights detect general objects; reliable pothole and dumping detection requires compatible civic-issue weights. Weights are not included.
- YOLO detections are included as context for Gemini or the rule-based triage. Missing weights, optional dependencies, or provider errors fall back gracefully. AI results are advisory and staff should review them.

AI severity is a triage aid. Staff should review and correct classifications.

## Database and uploads

The default database is `backend/civicai.db`. Set `DATABASE_URL` to a PostgreSQL connection string to use PostgreSQL or Supabase, for example:

```text
postgresql+psycopg://USER:PASSWORD@HOST:5432/DATABASE?sslmode=require
```

Tables are created and older report tables are upgraded at API startup. No sample reports or demo accounts are seeded. Images are stored in `backend/uploads` locally; Docker keeps them in a named volume. Hosted deployments should use Supabase Postgres and a **private** Supabase Storage bucket as described below. Images are served through an authenticated report endpoint.

## Docker Compose

From the project root, copy `.env.example` to `.env`, then run:

```powershell
docker compose up --build
```

The UI is at `http://localhost:8081` by default, the API is at `http://localhost:8001`, and Compose stores PostgreSQL data in a named volume. Change `CIVICAI_WEB_PORT` or `CIVICAI_API_PORT` in the root `.env` file if either host port is already in use.

## Free hosted deployment (Render + Supabase)

The repository includes a Render Blueprint at the project root in `render.yaml`. It defines a free Render API and static frontend. Supabase supplies persistent PostgreSQL and private photo storage. This is a free hobby/hackathon deployment, not a production service: Render says its free instances are not for production use. Check the providers' [Render Free limits](https://render.com/docs/free) and [Supabase pricing/limits](https://supabase.com/pricing) before deploying.

### 1. Create Supabase resources

1. Create a Supabase project and save its database password.
2. In **Storage**, create a bucket named `civicai-reports` and leave **Public bucket** turned off. The API uploads and retrieves files using the service-role key, so the browser never gets a public image URL or the privileged key.
3. In **Project Settings → API Keys**, copy the Project URL and a server-side secret key (`sb_secret_…`) if available. CivicAI also accepts the legacy `service_role` JWT key. Put either key only in Render's `SUPABASE_SERVICE_ROLE_KEY` field; never put it in frontend settings or GitHub.
4. Open **Connect** and copy the **Session pooler** URI for PostgreSQL. Render's free outbound network may not connect to Supabase's IPv6-only direct database endpoint, so use the session pooler. Replace the `postgresql://` prefix with `postgresql+psycopg://` and add `?sslmode=require` (or `&sslmode=require` if the URI already has query parameters). Preserve the username, host, port, and database supplied by Supabase, and URL-encode special characters in the password.

### 2. Push this repository to GitHub

Commit and push the project including `render.yaml`. Never commit `.env`, `backend/.env`, database files, or service-role keys; they are excluded by `.gitignore`. The current Git remote is `https://github.com/aakash012-create/CivicAI.git`.

### 3. Create the hosted services

1. Sign in to Render, choose **New → Blueprint**, and connect the GitHub repository.
2. Render reads `render.yaml` and asks for the values marked `sync: false`. Enter:

   | Variable | Value |
   | --- | --- |
   | `DATABASE_URL` | The prepared Supabase Session pooler URI |
   | `CIVICAI_ADMIN_EMAIL` | The email/login name you want for the first administrator |
   | `CIVICAI_ADMIN_PASSWORD` | A new, unique password (use at least 16 characters) |
   | `CORS_ORIGINS` | `https://civicai-web.onrender.com` |
   | `SUPABASE_URL` | Your Supabase Project URL, such as `https://<project-ref>.supabase.co` |
   | `SUPABASE_SERVICE_ROLE_KEY` | Supabase server-side secret key (`sb_secret_…`) or legacy `service_role` key |
   | `VITE_API_URL` | `https://civicai-api.onrender.com/api` |

   The two `.onrender.com` values correspond to the service names in `render.yaml`. If you rename either service because its name is unavailable, enter the new exact frontend origin in `CORS_ORIGINS` and the new API URL in `VITE_API_URL`.
3. Review the Blueprint and deploy. The API initializes its tables on startup and checks `/api/health`. The frontend build uses the API URL entered above. Sign in as the administrator with the credentials you configured; citizens can register from the sign-in page, and the administrator can create worker accounts.
4. Check `https://civicai-api.onrender.com/api/health`; then open `https://civicai-web.onrender.com` and submit a report with a photo. The Supabase private bucket stores photos persistently, and the backend requires remote image storage in this hosted configuration so uploaded photos are not silently written to Render's temporary disk.

Before enabling citizen registration on Render Free, configure one HTTPS email provider. For SendGrid, verify a sender under **Settings → Sender Authentication → Single Sender Verification**, create an API key with Mail Send permission, and add `SENDGRID_API_KEY` and `SENDGRID_FROM_EMAIL` to the Render `civicai-api` service. For Brevo, create an API key under **Settings → SMTP & API → API Keys & MCP**, register and verify a sender, and add `BREVO_API_KEY` and `BREVO_FROM_EMAIL`. Save and deploy. Keep provider keys in Render; do not commit them to GitHub. See the [SendGrid sender guide](https://www.twilio.com/docs/sendgrid/ui/sending-email/sender-verification), [Brevo API key guide](https://help.brevo.com/hc/en-us/articles/40159485019794-Create-and-manage-your-API-keys), [Brevo transactional email API](https://developers.brevo.com/docs/send-a-transactional-email), and [Render's SMTP port guidance](https://render.com/articles/can-i-send-email-over-smtp-from-render).

### Free plan behavior and AI

- Render Free web services sleep after 15 minutes without traffic and take roughly a minute to wake. Render's filesystem is temporary, so the Blueprint uses Supabase for both PostgreSQL and report photos. Render Free does not include persistent disks, and its free Postgres expires after 30 days.
- Supabase Free currently lists 500 MB database space, 1 GB file storage, and project pausing after a week of inactivity. A paused project can be resumed from the Supabase dashboard; the first request after a Render sleep or Supabase pause may take longer.
- AI credentials are optional. Without `GEMINI_API_KEY`, CivicAI still accepts reports and uses its built-in rule-based triage fallback. To use Gemini, add `GEMINI_API_KEY` to the Render API service environment. YOLO additionally needs the optional Python package and compatible model weights; no weights are included in this repository, so YOLO is not enabled by this Blueprint by default.
- This hosted app stores and tracks reports in its own database. It does not deliver them to a municipal, police, ministerial, or company system. Citizen email verification works only after an email provider is configured; password recovery emails are not included.

Docker Compose remains available for running the complete stack locally. For a public service, plan for reliable uptime, backups, account recovery, privacy review, and a staffed team responsible for reviewing reports; free hosting does not provide production guarantees.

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
