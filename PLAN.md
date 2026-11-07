# Build Plan

Build in this order. Stop at the end of each phase so it can be tried and reviewed.

## Phase 1 — Core tracker (no AI, no bot)

- Docker Compose with Postgres, backend, frontend
- Users, login, roles; seed an admin user from env
- Companies and contacts: create manually, edit, list with search/filters, contact page
- Statuses, closed outcomes, offline note, status history
- "Search on LinkedIn" link: `https://www.linkedin.com/search/results/people/?keywords=<name company, URL-encoded>`
- Profile URL field with normalisation and duplicate check
- Optional message timeline (paste sent/received text)

**Check:** officer can add a contact by hand and take it from New to Closed.

## Phase 2 — Uploads and extraction

- Web upload page (multiple screenshots), store files, link to uploads table
- Extraction service calling Ollama; JSON output; multiple people per image
- Background retry when Ollama is down; manual entry always possible
- Company-name matching suggestion; name + company duplicate flag; "also uploaded by"
- "My uploads" page for uploaders

**Check:** upload a few real screenshots; contacts appear as New with correct fields. Stop Ollama and confirm uploads still work.

## Phase 3 — Reminders and Today screen

- Next-reminder calculation (no-reply rule, two nudges, auto-close to No response, manual "Follow up on" date overrides)
- Stale filter for Request sent > 21 days
- On hold suggestions (on Moved offline) and reopen suggestions (on Not hiring / No response)
- Today screen
- Thorough tests for the reminder rules

**Check:** walk a contact through nudge 1, nudge 2 and auto-close using shifted dates in tests.

## Phase 4 — Telegram bot

- Invite codes in admin screen; `/start <code>` linking; ignore unlinked users
- Uploader: send screenshots → confirmation; `/status`
- Officer: daily 9:30 IST message, `/today`, contact cards with status buttons, Snooze 3 days, Log reply, Close with outcome, Moved offline with note
- Confirm web and bot stay in sync

**Check:** HoD uploads from phone; officer updates a contact from phone and sees it on the laptop.

## Phase 5 — Dashboard and polish

- Dashboard: contacted, replied, moved offline, closed by outcome, counts by status, month filter, pending requests count
- Responsive check on phone browser
- README: setup, env vars, backup of Postgres and screenshot folder

**Check:** HoD and officer can use it for a week without help.
