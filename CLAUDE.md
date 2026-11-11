# CLAUDE.md — Placement Outreach Tracker

Read `SPEC.md` for what to build and `PLAN.md` for the build order. Work one phase at a time and stop for review at the end of each phase.

## Most important rule

**Simplicity first.** The users are a placement officer and a HoD, not engineers. Fewer screens, fewer fields, plain labels. Do not add features, settings or statuses that aren't in SPEC.md. If something is unclear, ask instead of inventing.

## Hard constraints

- **Never automate LinkedIn.** No scraping, no login, no requests to linkedin.com from the server. The only LinkedIn-related code is building a search URL and normalising a pasted profile URL.
- **No AI message drafting.** The LLM is used only to read screenshots.
- **Free and self-hosted only.** No paid APIs or SaaS. Telegram Bot API is the only external service (the bot is removed for now; see below).
- **The app must work when the LLM is down.** Extraction failures never block uploads or manual entry.
- No inbound internet exposure. (If the Telegram bot comes back, it uses long polling.)

## Stack

- **Backend:** Python 3.11+, FastAPI, SQLAlchemy 2.x, Alembic, Pydantic v2
- **Database:** PostgreSQL 16
- **Frontend:** React + Vite + TypeScript, Tailwind CSS. Responsive (works in a phone browser).
- **Bot:** removed for now while the HoD and officer decide whether they want it; README.md says how to restore it (commit `81c8d0c`). When it was there: python-telegram-bot (v21+), long polling, its own process, using the same service layer.
- **Scheduler:** APScheduler inside the backend: extraction retries every 5 minutes and the daily auto-close (00:05 IST and at startup). Reminders and the stale filter are worked out from stored dates, not by jobs. The daily 9:30 IST message went with the bot.
- **LLM:** Ollama HTTP API (`/api/chat` with images). Configured by env: `OLLAMA_BASE_URL`, `OLLAMA_MODEL` (default `qwen2.5vl:7b`), `OLLAMA_TIMEOUT`.
- **Auth:** username + password (bcrypt), JWT in httpOnly cookie. Roles: `admin`, `officer`, `uploader`.
- **Packaging:** Docker Compose (postgres, backend, frontend served by nginx). Screenshots in a mounted volume.

## Conventions

- All business logic in a service layer (`backend/app/services/`). API routes are thin wrappers over it (so a bot, if it returns, behaves identically).
- Every status change goes through one function that writes `status_history` and recalculates the next reminder.
- Timezone: store UTC, display and schedule in `Asia/Kolkata`.
- Config via `.env`; provide `.env.example`. Never commit secrets.
- Role checks on every endpoint. Uploaders (the HoD) can view all contacts, companies and screenshots but change nothing; their Uploads page lists only their own uploads; Today stays officer/admin only.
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

- `users`: id, name, username, password_hash, role, is_active (`telegram_chat_id` and `telegram_invites` were dropped with the bot, migration 0005)
- `companies`: id, name, normalised_name
- `uploads`: id, uploaded_by, file_path, source (web), extraction_status (pending/done/failed), created_at
- `contacts`: id, upload_id, company_id, name, designation, profile_url (unique, nullable until found), status, closed_outcome, offline_note, follow_up_on (manual date), next_reminder_at, nudge_count, created_at, updated_at
- `contact_uploaders`: contact_id, user_id (for "also uploaded by")
- `interactions`: id, contact_id, direction (sent/received), text, occurred_at, logged_by
- `status_history`: id, contact_id, from_status, to_status, changed_by, changed_at

## Accounts (decided after the build)

Three accounts: admin (the owner), placement officer, HoD (role `uploader`). Only the admin adds or deletes accounts and changes passwords; there is no self-service password change. Accounts with activity can't be deleted, only deactivated.

## Definition of done for each phase

Runs with `docker compose up`, tests pass, README updated with how to run and anything that changed.
