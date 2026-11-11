# Placement Outreach Tracker

What it is: [SPEC.md](SPEC.md). Build order: [PLAN.md](PLAN.md). Rules for working on it: [CLAUDE.md](CLAUDE.md).

**Current state:** core tracker, screenshot uploads read by a vision LLM, follow-up reminders, Today screen, dashboard (also for the HoD), backups. **The Telegram bot (Phase 4) is taken out for now** while the HoD and officer decide whether they want it; see the end of this file.

## Set up on the office server

Needs: a small always-on Linux VM with Docker (Compose v2), on the office network. Network access to the Ollama server on PARAM Shavak.

1. Copy this folder to the server.
2. `cp .env.example .env` and fill it in: database password, a long random `JWT_SECRET`, admin login, and `OLLAMA_BASE_URL`. The variables are listed below.
3. On the Ollama host: `ollama pull qwen2.5vl:7b`.
4. `docker compose up -d --build`. Database migrations run automatically when the backend starts.
5. Open `http://<server>:8080` from a laptop on the office network or VPN, and log in as the admin.
6. **Users** page: add the placement officer (role *Placement officer*) and the HoD (role *Uploader (HoD)*). See **Accounts** below.
7. Set up daily backups (see **Backups** below).

Updating later: copy the new code over and run `docker compose up -d --build`.

## Environment variables

| Name | Purpose |
|---|---|
| `POSTGRES_PASSWORD` | Database password (used by both Postgres and the backend) |
| `JWT_SECRET` | Signs login cookies. Long random string. Changing it logs everyone out. |
| `ADMIN_USERNAME`, `ADMIN_PASSWORD`, `ADMIN_NAME` | First admin, created on startup if that username doesn't exist yet. Changing the password here later does nothing; use Users → Change password. |
| `WEB_PORT` | Port for the web app (default 8080) |
| `OLLAMA_BASE_URL` | Ollama server with a vision model, e.g. `http://<param-shavak-host>:11434`. For Ollama on the same Windows/Mac machine as Docker: `http://host.docker.internal:11434` |
| `OLLAMA_MODEL` | Vision model name (default `qwen2.5vl:7b`; pull it on the Ollama host with `ollama pull qwen2.5vl:7b`) |
| `OLLAMA_TIMEOUT` | Seconds to wait for one screenshot (default 120) |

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

## Today: "Your move"

Besides **Follow-ups due** and **New contacts**, the Today page lists everyone in **Connected**, **Replied** or **Moved offline**: the statuses where the next step is the officer's, which the no-reply rule (Messaged only) doesn't cover. Each one shows what to do ("They replied. Your turn to respond.") and how long it has been waiting, oldest first; 7 days or more is shown in amber. A contact with its own "Follow up on" date is left out until that date comes, when it appears under Follow-ups due.

## Accounts

Three accounts: the **admin** (the platform's owner), the **placement officer** and the **HoD**.

- Only the admin adds or deletes accounts and changes passwords (**Users** page). Nobody changes their own password; if someone forgets theirs, the admin sets a new one and tells them.
- An account with uploads, messages or status changes can't be deleted, so the history keeps its names. Untick **Active** instead: that person can no longer log in.
- The admin can't turn off, demote or delete their own account, so the platform always has an owner.
- **Auto logout:** after 30 minutes without any mouse, keyboard or touch activity, the tab logs out and the login page says why. The server enforces it too: a login lapses 30 minutes after its last request (`IDLE_MINUTES` in `backend/app/services/users.py`, `IDLE_MS` in `frontend/src/App.tsx`).
- **Two people in one browser:** a new tab always opens at the login page. Copy the site link into a new tab and sign in there as the other person; each tab keeps its own account, and reloading a tab keeps it signed in.
- **10 wrong passwords in a row** for a username lock it for 15 minutes (even with the right password). The count is kept in the backend's memory, so restarting the backend clears it.

## Smaller additions

- **The HoD sees Contacts and Companies** too, view only: every contact's page with its screenshot, status, messages and history, but no buttons to change anything. **My uploads** still lists only the HoD's own uploads, and Today stays the officer's.
- **Same screenshot twice:** a file that is exactly one sent before (or appears twice in one batch) is refused with "… was already uploaded on 7 Nov 2026 by HoD. Remove it and send the rest." Nothing in that batch is saved; the chosen files stay on the Upload page with every repeat marked **REPEAT**, and **Remove repeats** takes out just those so the rest can be sent. This only catches identical files: a new screenshot of the same profile is still caught later by the same-person check (**Check** → merge). Migration `0007` adds `uploads.sha256` and fingerprints the screenshots already stored.
- **Company names from screenshots:** the reader is told to use only the current employer, never a college or a location, and anything after " · " (LinkedIn's "Company · School" line) is dropped. When the officer corrects a contact's company, the old misread company is removed if nobody else is at it; migration `0008` cleared the ones left behind earlier.
- **Quicker day-to-day work:**
  - Contacts keeps its search and filters when you open a contact and come back (per tab).
  - A contact opened from Today, Contacts or a company page shows **← Today** (etc.), "2 of 7" and **Next →** to go through that list in order.
  - Once a New contact has a profile link, its page offers **Mark Request sent**.
  - Today's **Your move** has a **Messaged** button on Connected people.
  - Contacts: tick several **New** contacts and **Mark Request sent** for all of them at once.
  - A short **Saved ✓** appears after any change; the Updated column reads "3 days ago" (hover for the exact time); Uploads say how many screenshots are still being read.
- **Today** in the menu shows how many items are on the Today page.
- **Live refresh:** every page checks for changes every 15 seconds (and when you come back to the tab), so what other people do shows up without reloading. Tabs in the background don't check. These automatic checks don't count as activity, so an untouched tab still logs out after 30 minutes (`useLive` in `frontend/src/api.ts`).
- **Download CSV** on Contacts saves the contacts currently shown (after search and filters) as a spreadsheet that opens in Excel.
- If the server can't be reached or has an error, an amber bar at the top says so, with **Try again**, instead of a blank page.
- Migration `0006` adds database indexes on the columns Today, Contacts and the Dashboard filter by.
- GitHub runs the backend tests and the frontend type check on every push (`.github/workflows/tests.yml`; see the **Actions** tab on GitHub).

## What Phase 5 adds

- **Dashboard** (everyone, including the HoD): counts of people **contacted** (moved to *Request sent* or *Messaged*), **replied** and **moved offline**, plus **closed by outcome**. Each person is counted once. The **Month** filter (an IST calendar month) shows what happened in that month; leave it empty for all time. **Contacts by status** and **pending connection requests** are always "right now".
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
docker compose stop backend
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

## Telegram bot: removed for now

Phase 4 built a Telegram bot: HoD uploads from the phone, officer contact cards with buttons, and a 9:30 IST daily message. It has been taken out while the HoD and officer decide whether they want it. Migration `0005` drops its two database items (the `telegram_invites` table and `users.telegram_chat_id`).

To bring it back, restore it from git history: the last commit that had it is `81c8d0c`. That means `backend/bot.py`, `backend/app/services/telegram.py`, `backend/tests/test_telegram.py`, the invite endpoints and Admin page column, and the `bot` service in `docker-compose.yml`. Add a migration that recreates the two database items (`0005`'s downgrade has the exact definitions).
