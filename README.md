# Placement Outreach Tracker

What it is: [SPEC.md](SPEC.md). Build order: [PLAN.md](PLAN.md). Rules for working on it: [CLAUDE.md](CLAUDE.md).

**Current state: Phase 5, all phases built**: core tracker, screenshot uploads read by a vision LLM, follow-up reminders, Today screen, Telegram bot, dashboard, backups.

## Set up on the office server

Needs: a small always-on Linux VM with Docker (Compose v2), on the office network. Outbound HTTPS to `api.telegram.org` for the bot. Network access to the Ollama server on PARAM Shavak.

1. Copy this folder to the server.
2. `cp .env.example .env` and fill it in: database password, a long random `JWT_SECRET`, admin login, `OLLAMA_BASE_URL`, and the Telegram token/username. The variables are listed below.
3. On the Ollama host: `ollama pull qwen2.5vl:7b`.
4. `docker compose up -d --build`. Database migrations run automatically when the backend starts.
5. Open `http://<server>:8080` from a laptop on the office network or VPN, and log in as the admin.
6. **Admin** page: add the placement officer (role *Officer*) and the HoD (role *Uploader*). For each, click **Invite code** and send them the link to connect Telegram.
7. Set up daily backups (see **Backups** below).

Updating later: copy the new code over and run `docker compose up -d --build`.

## Environment variables

| Name | Purpose |
|---|---|
| `POSTGRES_PASSWORD` | Database password (used by both Postgres and the backend) |
| `JWT_SECRET` | Signs login cookies. Long random string. Changing it logs everyone out. |
| `ADMIN_USERNAME`, `ADMIN_PASSWORD`, `ADMIN_NAME` | First admin, created on startup if that username doesn't exist yet. Changing the password here later does nothing; use Admin → Reset password. |
| `WEB_PORT` | Port for the web app (default 8080) |
| `OLLAMA_BASE_URL` | Ollama server with a vision model, e.g. `http://<param-shavak-host>:11434`. For Ollama on the same Windows/Mac machine as Docker: `http://host.docker.internal:11434` |
| `OLLAMA_MODEL` | Vision model name (default `qwen2.5vl:7b`; pull it on the Ollama host with `ollama pull qwen2.5vl:7b`) |
| `OLLAMA_TIMEOUT` | Seconds to wait for one screenshot (default 120) |
| `TELEGRAM_BOT_TOKEN` | From @BotFather. Empty = no bot (the `bot` container exits quietly). |
| `TELEGRAM_BOT_USERNAME` | The bot's username without `@`. Optional; lets the Admin page show a one-tap `t.me/...?start=CODE` link. |

Screenshots are stored in the `screenshots` Docker volume; the database in `pgdata`.

## What Phase 1 does

- Login with roles: **Admin** (everything + users), **Officer** (contacts and companies), **Uploader** (sees a placeholder until Phase 2).
- Add a contact by hand (name, designation, company). Companies are matched ignoring case/punctuation ("Infosys." = "infosys").
- Contacts list with search and filters (status, company). Companies list → company page with its contacts.
- Contact page: edit fields, **Search on LinkedIn** link, paste the profile URL (normalised; a URL already used by another contact is refused with a link to that contact), status buttons (any status → any status), outcome required for *Closed*, short note required for *Moved offline*, optional message timeline, status history with who/when.

## What Phase 2 adds

- **Upload** page (everyone): drop several screenshots at once. Each is saved, then read by the LLM in the background; the page updates itself and shows who was added.
- One screenshot can contain several people (e.g. search results): one **New** contact each.
- **LLM down?** The upload is still saved, shows "The screenshot reader is offline. It will retry automatically", and is retried every 5 minutes (and on backend start). If the LLM answers with nonsense 3 times, or finds nobody, the upload is marked as not readable.
- **Uploads** page (officer/admin): every upload with its people; **Add a person by hand** works for any upload (and stops automatic reading of it). **My uploads** (uploaders): only their own uploads and the current status of each person.
- On the contact page, the officer is asked to confirm two things when they come up (contacts list marks these with **Check**):
  - *Close company name* ("Infosys Ltd" vs existing "Infosys"): **Yes, use Infosys** moves the contact; an emptied company is removed.
  - *Same name at the same company* as an existing contact: **Same person: merge** keeps the older contact (its status and history), adds the new screenshot and messages to it ("Uploaded by HoD, Officer"), and deletes the new one.
- Contact page shows the screenshot(s) and who uploaded them; a warning if the LLM said the image was unclear.

Data-model changes from CLAUDE.md: `contact_uploaders` became `contact_uploads (contact_id, upload_id)`: the uploader comes from the upload, and the link also tells which screenshot shows the person. `uploads` gained `attempts`, `error`, `unclear`; `contacts` gained `duplicate_of_id` and `suggested_company_id` (cleared once the officer answers).

## What Phase 3 adds

- **Today** (officer's home page): follow-ups due today or overdue, with the reason in plain words, a **Nudged** button and the profile link; below it, New contacts to process.
- **No-reply rule** (only for contacts in *Messaged*): reminder 5 days after the message → officer nudges on LinkedIn and taps **Nudged** → reminder 10 days later → second nudge → if still no reply 10 days later, the app closes it as *Closed – No response* (status history says "automatically"). Max two nudges. Moving a contact to *Messaged* again starts over.
  - The clock runs from moving to *Messaged* and from each **Nudged** tap. Pasting a message you sent doesn't reset it. Logging a reply ("They replied") stops it.
  - Days are counted in IST dates. The auto-close check runs at 00:05 IST and whenever the backend starts.
- **Follow up on** date (contact page): the officer's own date always wins over the automatic rule and also stops the auto-close. It works on any status, including Closed ("try again next quarter"). Once that date has come and the officer acts on the contact (changes status / nudges), the date is cleared and the automatic rule takes over again. A future date stays until it comes.
- **Stale requests**: *Request sent* for more than 21 days is hidden from the Contacts list. It still shows up when searching, and under the **Stale requests** filter, marked *Stale*. No reminders.
- **On hold / reopen suggestions**: after moving a contact to *Moved offline*, the app offers to put the company's other open contacts *On hold*. After closing a contact as *Not hiring* or *No response* (and nobody else at the company is still offline), it offers to reopen the *On hold* ones, each back to the status it had before. Nothing changes until the officer confirms.

Data-model changes: `contacts` gained `status_changed_at`, `follow_up_on`, `last_message_at`, `nudge_count`, `next_reminder_on`, `auto_close_on` (CLAUDE.md's `next_reminder_at` is a date, `next_reminder_on`, since reminders are per day). `status_history.changed_by` can be empty, meaning the app made the change.

## What Phase 4 adds: the Telegram bot

Setup: in Telegram, talk to **@BotFather** → `/newbot` → copy the token and username into `.env` → `docker compose up -d`. The bot uses long polling, so the server needs only outbound HTTPS to `api.telegram.org`; nothing is exposed.

Linking: **Admin → Invite code** next to a user. Give them the code (single use, 7 days). They send `/start CODE` to the bot, or tap the link if `TELEGRAM_BOT_USERNAME` is set. Chats that aren't linked get no answer (except a "that code didn't work" reply to a wrong `/start` code). **Unlink** on the Admin page, or deactivating the user, cuts them off.

- **HoD / uploaders**: send one or more screenshots (as photos or as files). The bot replies "Got it, reading…" and then "Added: Priya Sharma, Talent Acquisition Lead @ Infosys". If the reader is offline: "Saved…, it will be read automatically". `/status` shows their last 10 uploads and where each person is now.
- **Officer** (and admin): `/today` shows the follow-ups due and the count of New contacts, then one card per due contact (first 10; the rest are on the web Today page). Officers get the same thing automatically every day at **9:30 IST**.
- **Contact card**: name, designation @ company, status, why it's due, a LinkedIn profile button (or a LinkedIn search button), and buttons **Request sent · Connected · Messaged · Nudged · Replied · Moved offline · Close · Snooze 3 days · Log reply**.
  - **Close** swaps the buttons for the outcomes. **Moved offline** asks for a short note. **Log reply** asks for the reply text (saved to the timeline; it stops no-reply reminders). `/cancel` drops a pending question.
  - **Snooze 3 days** sets the contact's "Follow up on" date to 3 days from today.
  - The same On hold / reopen suggestions as the web app come up as a message with buttons.
- Web and bot call the same service functions on the same database, so a change in one shows up in the other on the next page load.

Notes:
- The daily 9:30 message runs in the bot process, not the backend scheduler, so that all Telegram code lives in one place.
- The bot lives at `backend/bot.py` and is built from the backend image.
- Screenshots sent to the bot are read right away by the bot process. A screenshot is never read twice: each one is claimed with `SELECT … FOR UPDATE SKIP LOCKED`, so the backend's retry job skips one the bot is reading.
- New table `telegram_invites (code, user_id, created_at, used_at)`. `users.telegram_chat_id` is now unique.

## What Phase 5 adds

- **Dashboard** (officer/admin): counts of people **contacted** (moved to *Request sent* or *Messaged*), **replied** and **moved offline**, plus **closed by outcome**. Each person is counted once. The **Month** filter (an IST calendar month) shows what happened in that month; leave it empty for all time. **Contacts by status** and **pending connection requests** are always "right now".
- Phone-browser fixes: the menu becomes one sideways-scrolling row, the contacts table hides Designation/Updated on narrow screens, and lists no longer flash "No contacts." while loading. All pages fit at 375 px wide with no sideways scrolling of the page.

## Backups

Two things hold all the data: the Postgres database and the screenshots volume. [backup.sh](backup.sh) saves both into `./backups` (one dated `.dump` + `.tgz` per day, 30 days kept):

```bash
./backup.sh
```

Run it daily from cron on the server (`crontab -e`):

```
30 1 * * * cd /path/to/outreach-tracker && ./backup.sh >> backups/backup.log 2>&1
```

Copy `backups/` somewhere off the server too (another machine or a network share). A backup on the same disk doesn't survive that disk failing.

Restore (stop the app first so nothing writes meanwhile):

```bash
docker compose stop backend bot
docker compose exec -T db pg_restore -U tracker -d tracker --clean --if-exists < backups/db-YYYY-MM-DD.dump
docker compose run --rm --no-deps -T -v "$PWD/backups:/backup" backend tar xzf /backup/screenshots-YYYY-MM-DD.tgz -C /data/screenshots
docker compose up -d
```

## Development without Docker

```bash
cd backend
python -m venv .venv && .venv/Scripts/pip install -r requirements.txt   # .venv/bin/pip on Linux/macOS
.venv/Scripts/python -m pytest                                          # tests use in-memory SQLite
```

Run the API against a local Postgres (or `DATABASE_URL=sqlite:///dev.db` for a quick try):

```bash
cd backend
alembic upgrade head
ADMIN_USERNAME=admin ADMIN_PASSWORD=password1 uvicorn app.main:app --reload
```

```bash
cd frontend
npm install
npm run dev    # http://localhost:5173, proxies /api to localhost:8000
```

After changing models: `alembic revision --autogenerate -m "what changed"`, review the file, commit it.
