# CLAUDE.md — Placement Outreach Tracker

Read `SPEC.md` for what to build and `PLAN.md` for the build order. Work one phase at a time and stop for review at the end of each phase.

## Most important rule

**Simplicity first.** The users are a placement officer and a HoD, not engineers. Fewer screens, fewer fields, plain labels. Do not add features, settings or statuses that aren't in SPEC.md. If something is unclear, ask instead of inventing.

## Hard constraints

- **Never automate LinkedIn.** No scraping, no login, no requests to linkedin.com from the server. The only LinkedIn-related code is building a search URL and normalising a pasted profile URL.
- **No AI message drafting.** The LLM is used only to read screenshots.
- **Free and self-hosted only.** No paid APIs or SaaS. Telegram Bot API is the only external service, plus, for screenshots from outside the office, a free Google Apps Script bot that drops them in Google Drive for Shavak to fetch (`drive-inbox/Code.gs`, `services/inbox.py`), since IT blocks Telegram on Shavak; and Gmail SMTP (the user's choice) for the officer's notices by email. From outside the office the website runs on Cloudflare Pages (free) and reaches Shavak through a Google Drive relay (`relay/relay.mjs`, `backend/app/relay.py`), as in Abhilekh: Shavak only connects out. The relay must never keep cookies between requests (`api_client`, tested). Faster path: Shavak keeps a WebSocket open out to Cloudflare (`hub/hub.mjs`, a free Durable Object; `serve_hub` in relay.py); Drive is its fallback.
- **The app must work when the LLM is down.** Extraction failures never block uploads or manual entry.
- Runs on the office network, or (decided later) on a free Oracle Cloud VM where only Caddy's HTTPS (80/443) is open; see README "Put it on the internet". Nothing else accepts inbound connections; the Telegram bot uses long polling.

## Stack

- **Backend:** Python 3.11+, FastAPI, SQLAlchemy 2.x, Alembic, Pydantic v2
- **Database:** PostgreSQL 16
- **Frontend:** React + Vite + TypeScript, Tailwind CSS. Responsive (works in a phone browser).
  Look (redesigned Dec 2026, theme in `frontend/src/index.css`): the world of post. Aubergine purple is the main colour, with pink = they replied, amber = waiting, green = a result, red = a problem; no teal, no blue. Light and dark. Status colours live in one place (`COLOR` in `Contacts.tsx`). Pop-ups use Astryx through `ask.tsx` (loaded on first use); never the browser's `confirm`/`prompt`/`alert`.
- **Bot:** python-telegram-bot (v21+), long polling, its own process (`backend/bot.py`), using the same service layer. Mainly for the HoD to send screenshots from the phone; the officer gets cards and a 9:30 IST daily message.
- **Scheduler:** APScheduler inside the backend: extraction retries and the Drive inbox fetch every 5 minutes, and the daily auto-close (00:05 IST and at startup); the officer's notices (`services/notifications.py`): the Today list at 09:30 IST; HoD screenshots are announced as soon as they are read, with a 5-minute check as backup. Reminders and the stale filter are worked out from stored dates, not by jobs. The daily 9:30 IST message runs in the bot process.
- **LLM:** Ollama HTTP API (`/api/chat` with images). Configured by env: `OLLAMA_BASE_URL`, `OLLAMA_MODEL` (default `qwen2.5vl:7b`), `OLLAMA_TIMEOUT`.
- **Auth:** username + password (bcrypt), JWT in httpOnly cookie. Roles: `admin`, `officer`, `uploader`.
- **Packaging:** Docker Compose (postgres, backend, bot, frontend served by nginx; plus Caddy for HTTPS on the public server via `docker-compose.public.yml`). Screenshots in a mounted volume. On PARAM Shavak (no admin rights, so no Docker) `local.sh` runs the same pieces from a conda env instead, and the backend serves the built website itself (`WEB_DIR`); keep both ways working.

## Conventions

- All business logic in a service layer (`backend/app/services/`). API routes are thin wrappers over it (so the bot behaves identically).
- Every status change goes through one function that writes `status_history` and recalculates the next reminder.
- Timezone: store UTC, display and schedule in `Asia/Kolkata`.
- Config via `.env`; provide `.env.example`. Never commit secrets.
- Role checks on every endpoint. Uploaders (the HoD) can view all contacts, companies and screenshots but change nothing; their My screenshots page lists only their own uploads; Today stays officer/admin only.
- Tests: pytest for services (status transitions, reminder rules, dedupe, URL normalisation). Keep the reminder logic well tested — it's the trickiest part.
- Plain-English labels in the UI exactly matching the status names in SPEC.md.

## Suggested layout

```
backend/
  app/
    api/          # FastAPI routers
    models/       # SQLAlchemy models
    schemas/      # Pydantic
    services/     # business logic (contacts, companies, reminders, extraction, users)
    scheduler.py
    main.py
  alembic/
  tests/
frontend/
  src/
docker-compose.yml
.env.example
README.md
```

## Data model (starting point — adjust only if needed)

- `users`: id, name, username, password_hash, role, telegram_chat_id (unique), is_active, email, app_key (Android app's notification key); plus `telegram_invites` (dropped in migration 0005, back in 0009)
- `companies`: id, name, normalised_name
- `uploads`: id, uploaded_by, file_path, source (web), extraction_status (pending/done/failed), created_at, officer_told
- `notifications`: id, user_id, text, link, created_at, read_at (officer only; migration 0010)
- `contacts`: id, upload_id, company_id, name, designation, profile_url (unique, nullable until found), status, closed_outcome, offline_note, follow_up_on (manual date), next_reminder_at, nudge_count, created_at, updated_at
- `contact_uploaders`: contact_id, user_id (for "also uploaded by")
- `interactions`: id, contact_id, direction (sent/received), text, occurred_at, logged_by
- `status_history`: id, contact_id, from_status, to_status, changed_by, changed_at

## Accounts (decided after the build)

Three accounts: admin (the owner), placement officer, HoD (role `uploader`). Only the admin adds or deletes accounts and changes passwords; there is no self-service password change. Accounts with activity can't be deleted, only deactivated.

## Definition of done for each phase

Runs with `docker compose up`, tests pass, README updated with how to run and anything that changed.
