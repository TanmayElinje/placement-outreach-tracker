# Placement Outreach Tracker

What it is: [SPEC.md](SPEC.md). Build order: [PLAN.md](PLAN.md). Rules for working on it: [CLAUDE.md](CLAUDE.md).

**Current state:** core tracker, screenshot uploads read by OCR and an LLM, follow-up reminders, Today screen, dashboard (also for the HoD), report for the HoD, notifications for the officer, backups. (The Telegram bot is gone: from anywhere, everyone uses the website on Cloudflare Pages.)

## Set up on the office server

Needs: a small always-on Linux VM with Docker (Compose v2), on the office network. Network access to the Nemotron (vLLM) server on PARAM Shavak.

1. Copy this folder to the server.
2. `cp .env.example .env` and fill it in: database password, a long random `JWT_SECRET`, admin login, `READER_URL` and `READER_API_KEY`. The variables are listed below.
3. Check the server can reach the reader: `curl -H "Authorization: Bearer <key>" <READER_URL>/v1/models` lists `nemotron-batch`.
4. `docker compose up -d --build`. Database migrations run automatically when the backend starts.
5. Open `http://<server>:8080` from a laptop on the office network or VPN, and log in as the admin.
6. **Users** page: add the placement officer (role *Placement officer*) and the HoD (role *Uploader (HoD)*). See **Accounts** below.
7. Set up daily backups (see **Backups** below).

Updating later: copy the new code over and run `docker compose up -d --build`.

No admin rights for Docker on the server (as on PARAM Shavak)? See **Run on Shavak without Docker** below.

## Run on Shavak without Docker

For PARAM Shavak, where our account has no admin rights (no `sudo`, not in the `docker` group). [local.sh](local.sh) runs everything as your own user from a conda env: PostgreSQL, the backend (which then also serves the website, since there's no nginx) and, if set up, the relay for the Cloudflare site. Everything the app stores is in `data/` inside the project folder.

1. **Conda env** with Python, PostgreSQL and Node.js (once):
   ```bash
   conda create -y -n outreach-tracker -c conda-forge python=3.12 postgresql=16 nodejs=22
   conda activate outreach-tracker
   ```
   If the env already exists, add what's missing instead: `conda install -y -n outreach-tracker -c conda-forge python=3.12 postgresql=16 nodejs=22`.
2. **Screenshot reader:** Nemotron, on the vLLM server Abhilekh uses. The OCR in front of it is Abhilekh's too (PaddleOCR); `setup` installs it (about 1 GB). The server belongs to someone else, so make sure they agree to the tracker using it.
3. **Settings:** in the project folder, `cp .env.example .env && nano .env`. Set strong `POSTGRES_PASSWORD`, `JWT_SECRET` and `ADMIN_PASSWORD`, and copy `READER_URL`, `READER_MODEL`, `READER_API_KEY`, `OCR_MODEL` and `OCR_MODEL_DIR` from Abhilekh's `.env`. From outside the office, the HoD sends screenshots through the website on Cloudflare Pages (below). If port 8080 is taken on Shavak, set another `WEB_PORT`. The database listens only on Shavak itself, on port 5433 (`PGPORT` to change it).
4. **Set up:** `./local.sh setup` (installs the Python packages, builds the website, creates the database; a few minutes).
5. **Start:** `./local.sh start`. It keeps running after you log out. Open `http://<Shavak IP>:8080` from a laptop on the office network (try each address `hostname -I` shows, except `172.17.0.1`).
6. **Accounts:** log in as the admin, then add the placement officer and the HoD on **Users**.
7. **Start after a reboot, and daily backups:** `crontab -e` and add (use the real folder path):
   ```
   @reboot cd /home/tanmaye/placement-outreach-tracker && ./local.sh start >> data/logs/cron.log 2>&1
   30 1 * * * cd /home/tanmaye/placement-outreach-tracker && ./local.sh backup >> backups/backup.log 2>&1
   ```
   Cron doesn't need the conda env activated; `setup` remembered where it is.

Other commands: `./local.sh stop`, `./local.sh status`. Logs are in `data/logs/` (`backend.log` first if something's wrong).

Contacts saved with the company "Unknown" (the reader missed it): `./local.sh fill-companies` reads their screenshots again and fills in what it finds.

Updating later: copy the new code over (`git pull`, or unpack a new zip over the folder; `data/` and `.env` are kept), then `./local.sh stop && ./local.sh setup && ./local.sh start`.

Restore a backup (replaces the current data): `./local.sh restore 2026-12-01`, then `./local.sh start`. To bring data over from a Docker install, copy its `db-….dump` and `screenshots-….tgz` into `backups/` and restore them the same way.

## Put it on the internet (free Oracle Cloud server)

Use this when the app must be reachable from anywhere, not only the office network. It runs the same Docker setup on an Oracle Cloud "Always Free" server, with free HTTPS from Let's Encrypt (Caddy, in [docker-compose.public.yml](docker-compose.public.yml)). Only ports 80 and 443 are open, and login cookies are sent over HTTPS only.

**What doesn't work there:** the screenshot reader. Nemotron runs on PARAM Shavak inside the office network, which the cloud server can't reach. Screenshots still upload and wait to be read; the officer adds the people by hand from the screenshot (the app is built to work like this when the reader is down).

1. **Account:** sign up at [oracle.com/cloud/free](https://www.oracle.com/cloud/free/). A card is needed to verify you; Always Free resources aren't charged. Pick the home region carefully (e.g. India South (Hyderabad) or India West (Mumbai)); it can't be changed later.
2. **Server:** Compute → Instances → Create instance.
   - Image: **Ubuntu 24.04**. Shape: **VM.Standard.A1.Flex** (Ampere, Always Free), 2 OCPUs, 12 GB memory. If it says "out of capacity", try again later or another availability domain.
   - Networking: keep "Assign a public IPv4 address" on. Save the SSH private key it offers.
   - When it's running, note its **public IP address**.
3. **Open ports 80 and 443:**
   - In Oracle: the instance's subnet → Security list → Add ingress rules: source `0.0.0.0/0`, TCP, destination ports `80` and `443`.
   - On the server too (Oracle's Ubuntu image has its own firewall):
     ```bash
     sudo iptables -I INPUT 6 -p tcp -m multiport --dports 80,443 -m state --state NEW -j ACCEPT
     sudo netfilter-persistent save
     ```
4. **Free web address:** sign in at [duckdns.org](https://www.duckdns.org), create a subdomain (e.g. `cdac-outreach`) and set its IP to the server's public IP. The address is then `cdac-outreach.duckdns.org`.
5. **Docker:** connect with `ssh -i <key file> ubuntu@<public IP>`, then:
   ```bash
   curl -fsSL https://get.docker.com | sudo sh
   sudo usermod -aG docker ubuntu   # then log out and back in
   ```
6. **Code** (the repo is private): on the server run `ssh-keygen -t ed25519` (Enter for every question) and `cat ~/.ssh/id_ed25519.pub`. Add that key on GitHub: repo → Settings → Deploy keys → Add deploy key (read-only). Then:
   ```bash
   git clone git@github.com:TanmayElinje/placement-outreach-tracker.git outreach-tracker
   cd outreach-tracker && cp .env.example .env && nano .env
   ```
7. **`.env` on the server:** new strong `POSTGRES_PASSWORD`, `JWT_SECRET` and `ADMIN_PASSWORD` (don't reuse the local ones), and:
   ```
   DOMAIN=cdac-outreach.duckdns.org
   COMPOSE_FILE=docker-compose.yml:docker-compose.public.yml
   READER_URL=http://localhost:8010
   ```
   `READER_URL` points at nothing on purpose (see above).
8. **Start:** `docker compose up -d --build` (the first build takes a few minutes). Open `https://cdac-outreach.duckdns.org`; the certificate is fetched automatically on the first visit.
9. **Accounts:** log in as the admin, add the officer and HoD with strong passwords (the site is public).
10. **Backups:** set up the daily `backup.sh` cron as in **Backups** below, and copy `backups/` off the server now and then.

To bring your existing data instead of starting empty: run `./backup.sh` on the PC (Git Bash), copy the two newest files to the server (`scp -i <key file> backups/<files> ubuntu@<public IP>:outreach-tracker/backups/`), and follow **Restore** below on the server.

Updating later: `git pull && docker compose up -d --build` on the server.

## iPhone: Add to Home Screen

There's no iPhone app (building one needs a Mac, and a free Apple account makes it stop working every 7 days). The website does the same job: on the iPhone, open the tracker's address in **Safari**, tap **Share**, then **Add to Home Screen**. It gets the app's icon and opens full screen, without Safari's bars. Uploading screenshots, CSV downloads, printing and dark mode all work; updates arrive by themselves. What it can't do, unlike the Android app: take screenshots shared from Photos, or show phone notifications (an iPhone allows those only for HTTPS sites). Like the Android app, it reaches Shavak only on the office Wi-Fi.

## Use the tracker from outside the office (Cloudflare Pages)

Shavak takes no connections from outside, so from outside the office the website runs on Cloudflare Pages (free) and
reaches Shavak through Google Drive, the same way as Abhilekh's student site. The site's one function
(`functions/api/[[path]].js`, the relay itself in `relay/relay.mjs`) writes each request into a Drive folder;
`backend/app/relay.py` on Shavak picks it up, replays it against the tracker's own API and writes the answer back.
Shavak only ever connects out, to Google. Logins, roles and every rule are Shavak's own, so nothing else changes. Each
click from outside takes a few seconds (two Drive writes), and pages refresh every minute instead of every 15 seconds.
Up to about 20 screenshots go in one upload. In the office nothing changes: use Shavak's own address as before.

1. **Drive sign-in, on Shavak.** The relay uses a Google sign-in with Drive access. Abhilekh's will do (it's already on
   Shavak); then create the relay's folder and get the settings:
   ```bash
   ./local.sh relay-setup ~/pgcp-doc-verification/backend/secrets/drive_token.json
   ```
   It copies the sign-in to `data/drive_token.json` and prints the settings for steps 2 and 3. Keep them private.
2. **Start the relay.** Add the printed `RELAY_REQUESTS_FOLDER=...` to `.env`, then `./local.sh stop && ./local.sh start`.
   `./local.sh status` shows `relay: running`; its log is `data/logs/relay.log`.
3. **The site, on Cloudflare.** Workers & Pages → Create → Pages → Connect to Git → this repository. Framework preset:
   none. Build command: `cd frontend && npm ci --no-audit --no-fund && npm run build`. Build output directory:
   `frontend/dist`. Root directory: empty. Under Variables add `NODE_VERSION` = `22`, `VITE_RELAY` = `1`, and the
   four printed by step 1 (the three Google ones as secrets). Deploy. The site is `https://<project name>.pages.dev`,
   and every push to `main` updates it by itself.
4. **Phones.**
   - Android app (1.4 or later): it asks for two addresses, Shavak's and the `pages.dev` one, and picks Shavak whenever
     the phone can reach it, the Cloudflare one otherwise. An app set up before keeps working in the office and asks
     for the outside address the first time Shavak can't be reached. Notifications come both ways.
   - iPhone: an iPhone can't switch between the two by itself. Add the `pages.dev` address to the Home Screen to have it
     work everywhere (a little slower in the office too), or keep Shavak's for office-only.
   - Each address is its own website, so log in once on each.

**Faster: the open line (recommended).** Through Drive each click takes a few seconds. With this, Shavak keeps a line
open **out** to Cloudflare (it reaches `*.pages.dev`) and requests come down it in a fraction of a second; Drive stays
as the fallback when the line is down and for anything over 1 MB. It uses a small extra Worker, `outreach-hub`
([hub/hub.mjs](hub/hub.mjs)), holding the line in a free Cloudflare Durable Object.

5. **A key both sides share.** On Shavak: `python -c "import secrets; print(secrets.token_urlsafe(32))"`. Add to `.env`:
   ```
   RELAY_HUB_URL=wss://<project name>.pages.dev/hub/connect
   RELAY_HUB_KEY=<that key>
   ```
6. **The hub Worker.** Cloudflare → Workers & Pages → Create application → From Git repository → Continue with GitHub →
   this repository. Project name: `outreach-hub` (as `"name"` in [hub/wrangler.jsonc](hub/wrangler.jsonc)). Build
   command: empty. Deploy command: `npx wrangler deploy`. Path (root directory): `hub`. Deploy. It has no public address
   of its own; only the website's function talks to it.
7. **Connect the website to it.** The Pages project → Settings → Bindings → Add → Durable Object namespace: variable name
   `HUB`, Worker `outreach-hub`, class `Hub`. Then Settings → Variables and Secrets: add `HUB_KEY` as a Secret, the same
   key as step 5. Then Deployments → the latest → ⋯ → Retry deployment, so both take effect.
8. **On Shavak:** `git pull && ./local.sh setup && ./local.sh stop && ./local.sh start` (setup installs `websockets`).
   `data/logs/relay.log` shows "Line to Cloudflare open"; requests that came down it end in "(line)".

If outside access stops working: `./local.sh status` (is the relay running?) and `data/logs/relay.log`. The line
reopens by itself within 5 seconds of a drop; meanwhile requests go through Drive.

## Android app

[android/](android/) is a small Kotlin app that opens the tracker's own website, so every screen and every website update shows up in it with no new APK. It adds only what a phone browser view can't do by itself: choosing screenshots from the gallery, sharing them to it from the gallery (Share → Outreach Tracker; they open on the Upload page, ready to send), saving CSVs to Downloads, printing the report (or saving it as PDF), and the back button. LinkedIn links open in the phone's browser or LinkedIn app. Needs Android 10 or newer.

On first launch it asks for two addresses: Shavak's (`http://<Shavak IP>:8080`, the one you'd type in a browser in the office) and, if set up, the Cloudflare one for outside the office (see **Use the tracker from outside the office**). It uses Shavak's whenever the phone can reach it. If neither can be reached, it asks again.

**Build the APK** (needs only Docker; the first build downloads a few GB), in PowerShell from the repo folder:

```powershell
docker run --rm -v "${PWD}/android:/app" -v "${PWD}/android/.android:/root/.android" -v outreach-gradle:/root/.gradle -w /app ghcr.io/cirruslabs/android-sdk:34 sh gradlew assembleDebug
```

The APK is `android/app/build/outputs/apk/debug/app-debug.apk`. Send it to the phones; each one allows "Install unknown apps" for the app it was opened from. `android/.android/` holds the signing key: keep it (it's not in git), because an APK signed with a different key won't install over the old one; the phone would have to uninstall first. Rebuild only when the app itself changes (`android/`), and raise `versionCode` in [android/app/build.gradle.kts](android/app/build.gradle.kts) when you do.


## Notifications

For the placement officer only (not the HoD): the **9:30 AM Today list** (follow-ups due, people waiting on him, New contacts; nothing is sent on a day with nothing to do) and **screenshots the HoD sent**, once they've been read (one notice per batch, naming the people added). Each one shows:

- **Under the bell** in the web app (sidebar on a computer, top bar on a phone), with a count of new ones. Tapping one opens Today or Screenshots.
- **As a phone notification** in the Android app, once the officer has signed in there (Android asks to allow notifications). The app checks every 15 minutes while the phone can reach the server, so on Shavak only on the office Wi-Fi. Logging out stops them; so does the admin changing the officer's password (a lost phone).
- **By email**, if SMTP is set up and the admin has filled in the officer's "Email for notices" on the Users page.

**Gmail as the mail server:** on the Gmail account that sends them, turn on 2-Step Verification, then create an app password at [myaccount.google.com/apppasswords](https://myaccount.google.com/apppasswords). In `.env`: `SMTP_HOST=smtp.gmail.com`, `SMTP_PORT=587`, `SMTP_USER=<that Gmail address>`, `SMTP_PASSWORD=<the 16-letter app password>`, and `APP_URL=http://<Shavak IP>:8080` for the link in each email. Restart the app. Shavak must be allowed to reach `smtp.gmail.com` on port 587: if no email arrives, look for "Couldn't send the email" in `data/logs/backend.log`. Email failing never stops anything else.

## Environment variables

| Name | Purpose |
|---|---|
| `POSTGRES_PASSWORD` | Database password (used by both Postgres and the backend) |
| `JWT_SECRET` | Signs login cookies. Long random string. Changing it logs everyone out. |
| `ADMIN_USERNAME`, `ADMIN_PASSWORD`, `ADMIN_NAME` | First admin, created on startup if that username doesn't exist yet. Changing the password here later does nothing; use Users → Change password. |
| `WEB_PORT` | Port for the web app (default 8080) |
| `READER_URL` | The vLLM server with Nemotron, e.g. `http://127.0.0.1:8010` on Shavak itself. For testing, Ollama on the same Windows/Mac machine as Docker also works: `http://host.docker.internal:11434` |
| `READER_MODEL` | Model name on that server (default `nemotron-batch`) |
| `READER_API_KEY` | The key its owner gave (the same as Abhilekh's). Empty = none sent. |
| `READER_TIMEOUT` | Seconds to wait for one answer (default 120) |
| `OCR_MODEL`, `OCR_MODEL_DIR` | PaddleOCR's model (default `PP-OCRv6_medium`, Abhilekh's) and a folder to read it from (`local.sh` only; on Shavak `/home/shared/models/paddleocr/official_models`). No folder, or not in it: downloaded once, on first use. |
| `DOMAIN`, `COMPOSE_FILE` | Public server only; see **Put it on the internet**. |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `APP_URL` | The officer's notices by email (see **Notifications**). Empty `SMTP_HOST` = no email. |

Screenshots are stored in the `screenshots` Docker volume; the database in `pgdata`.

## What Phase 1 does

- Login with roles: **Admin** (everything + users), **Officer** (contacts and companies), **Uploader** (sees a placeholder until Phase 2).
- Add a contact by hand (name, designation, company). Companies are matched ignoring case/punctuation ("Infosys." = "infosys").
- Contacts list with search and filters (status, company). Companies list → company page with its contacts.
- Contact page: edit fields, **Search on LinkedIn** link, paste the profile URL (normalised; a URL already used by another contact is refused with a link to that contact), status buttons (any status → any status), outcome required for *Closed*, short note required for *Moved offline*, optional message timeline, status history with who/when.

## What Phase 2 adds

- **Upload** page (everyone): drop several screenshots at once. Each is saved, then read in the background: PaddleOCR, on the app's own CPU, turns it into text, and Nemotron picks the people out of that text (the image itself is never sent). A name that isn't in the text is refused as made up; the page updates itself and shows who was added.
- One screenshot can contain several people (e.g. search results): one **New** contact each.
- **LLM down?** The upload is still saved, shows "The screenshot reader is offline. It will retry automatically", and is retried every 5 minutes (and on backend start). If the LLM answers with nonsense 3 times, or finds nobody, the upload is marked as not readable. An answer that lists the same person twice, or stock names like "John Doe", counts as nonsense: the model didn't really see the image and made people up.
- **Screenshots** page (officer/admin): every upload with its people; **Add a person by hand** works for any upload (and stops automatic reading of it). **My screenshots** (uploaders): only their own uploads and the current status of each person.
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

- **The HoD sees Contacts and Companies** too, view only: every contact's page with its screenshot, status, messages and history, but no buttons to change anything. **My screenshots** still lists only the HoD's own uploads, and Today stays the officer's.
- **Same screenshot twice:** a file that is exactly one sent before (or appears twice in one batch) is refused with "… was already uploaded on 7 Nov 2026 by HoD. Remove it and send the rest." Nothing in that batch is saved; the chosen files stay on the Upload page with every repeat marked **REPEAT**, and **Remove repeats** takes out just those so the rest can be sent. A screenshot whose people were all deleted can be sent again; such screenshots, and duplicates merged into an earlier person, no longer show on Screenshots. This only catches identical files: a new screenshot of the same profile is still caught later by the same-person check (**Check** → merge). Migration `0007` adds `uploads.sha256` and fingerprints the screenshots already stored.
- **Delete a contact** (officer and admin): **Delete** next to **Edit details** on the contact's page, next to each person on **Screenshots**, or tick several on **Contacts** and press **Delete** in the bar that appears (all after a "can't be undone" check). Any contact can be ticked; **Mark Request sent** in that bar only changes the New ones. Its messages and status history go too; the screenshot it came from stays. For mistakes and leftover duplicates; use **Same person: merge** when the app spots the duplicate itself.
- **Duplicates with an Unknown company:** when the reader misses a company, the same name is enough for the "same person?" question. The question says when and by whom the original was first added.
- **Company names from screenshots:** the reader is told to use only the current employer, never a college or a location, and anything after " · " (LinkedIn's "Company · School" line) is dropped. When the officer corrects a contact's company, the old misread company is removed if nobody else is at it; migration `0008` cleared the ones left behind earlier.
- **Quicker day-to-day work:**
  - Contacts keeps its search and filters when you open a contact and come back (per tab).
  - A contact opened from Today, Contacts or a company page shows **← Today** (etc.), "2 of 7" and **Next →** to go through that list in order.
  - Once a New contact has a profile link, its page offers **Mark Request sent**.
  - Today's **Your move** has a **Messaged** button on Connected people.
  - Contacts: tick several **New** contacts and **Mark Request sent** for all of them at once.
  - A short **Saved ✓** appears after any change; the Updated column reads "3 days ago" (hover for the exact time); Screenshots says how many screenshots are still being read.
- **Today** in the menu shows how many items are on the Today page.
- **Live refresh:** every page checks for changes every 15 seconds (and when you come back to the tab), so what other people do shows up without reloading. Tabs in the background don't check. These automatic checks don't count as activity, so an untouched tab still logs out after 30 minutes (`useLive` in `frontend/src/api.ts`).
- **Download CSV** on Contacts saves the contacts currently shown (after search and filters) as a spreadsheet that opens in Excel.
- If the server can't be reached or has an error, an amber bar at the top says so, with **Try again**, instead of a blank page.
- Migration `0006` adds database indexes on the columns Today, Contacts and the Dashboard filter by.
- GitHub runs the backend tests and the frontend type check on every push (`.github/workflows/tests.yml`; see the **Actions** tab on GitHub).

## What Phase 4 added: the Telegram bot (removed)

The bot (and the Telegram-to-Google-Drive inbox for screenshots from outside the office) was removed once the website went on Cloudflare Pages: the HoD and the officer use the website, or the Android/iPhone app, from anywhere. Migration `0011` drops `telegram_invites` and `users.telegram_chat_id`; older uploads may still say `telegram` as their source. Delete any `TELEGRAM_*` and `DRIVE_INBOX_*` lines from `.env`; they do nothing now.

## What Phase 5 adds

- **Dashboard** (everyone, including the HoD): counts of people **contacted** (moved to *Request sent* or *Messaged*), **replied** and **moved offline**, plus **closed by outcome**. Each person is counted once. The **Month** filter (an IST calendar month) shows what happened in that month. It opens on the current month, so the figures start afresh each month; **All time** shows everything. **Contacts by status** and **pending connection requests** show where everyone stood at the end of that month (right now for the current month and for all time). Charts: **contacts added** each day of the month (all time: by day, week or month since the first contact), **from contact to result**, **closed by outcome** and **contacts by status**. Like every list, it refreshes by itself every 15 seconds while open. **Click any bar** (on the Dashboard or the report) to open Contacts listing exactly the people it counts; a note at the top says which bar, with **Show everyone** to go back to the full list.
- **Report for HoD** (officer and admin): two buttons at the top of the Dashboard, for the month picked or for all time (from the first contact to today); there is no separate tab and nothing extra on screen. **Generate Report** prints the Dashboard as it stands (or saves it as PDF) with, added on paper only, the **companies reached**, the **results** (everyone closed, *Drive happened* and *Hired* first) and the **warm leads** (who replied or moved offline, with the offline note); the menu and buttons are left off the page. **Download for Excel** saves the report as a CSV, which also lists every new contact (when, who added them, and where each stands now).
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
