# Placement Outreach Tracker — Product Spec

## 1. Purpose

C-DAC Mumbai's placement team reaches out to recruiters and hiring managers on LinkedIn to get placements for PGCP-AI students.

**Today:** the HoD posts LinkedIn profile screenshots in a WhatsApp group, and the placement officer contacts each person manually. Nobody can easily see who was contacted, what they replied, or what happens next.

**This app:** a simple tracker. The HoD uploads screenshots, the app reads the name, designation and company, and the officer works through the list, contacting people himself on LinkedIn and recording progress.

**Guiding principle: keep it simple.** Few screens, few clicks, plain words. When in doubt, leave the feature out.

## 2. What this app does NOT do

- No automation on LinkedIn: no logging in, scraping, searching, sending requests or messages. All LinkedIn activity is done by the officer by hand.
- No AI-drafted messages. The officer writes every message himself.
- No contact-detail finding (emails, phone numbers). Out of scope.
- No email/WhatsApp tracking. LinkedIn only.

## 3. Users and roles

| Role | Who (now) | Can do |
|---|---|---|
| Admin | Tanmay | Everything, plus manage users and Telegram invite codes |
| Officer | Placement officer | See and edit all contacts and companies, change statuses, log messages, see dashboard |
| Uploader | HoD | Upload screenshots; see only their own uploads and each one's current status |

**Future:** more uploaders (other faculty, etc.). Build the Uploader role so adding people later needs no code changes.

## 4. Core flow

1. **Upload.** Uploader sends one or more screenshots (web app or Telegram bot).
2. **Extract.** A vision LLM reads each screenshot and returns name, designation, company. A screenshot may contain more than one person (e.g. search results); create one contact per person.
3. **Review.** New contacts appear with status **New**. The officer checks and corrects the extracted fields.
4. **Find profile.** For each contact the app shows a **"Search on LinkedIn"** link (pre-filled with name + company). The officer clicks it, finds the right person, and pastes the profile URL back.
5. **Contact.** The officer sends the connection request / message on LinkedIn himself, then updates the status in the app with one tap. He can optionally paste what he sent.
6. **Track.** He logs replies (optional paste), updates status, and the app reminds him about follow-ups.

## 5. Statuses

| Status | Meaning |
|---|---|
| New | Uploaded, not yet acted on |
| Request sent | Connection request sent (with or without a note) |
| Connected | Request accepted |
| Messaged | Officer has messaged them |
| Replied | They replied |
| Moved offline | Conversation moved to email/phone. Officer adds a free-text note (e.g. "Shared HR email"). Stays open until he sets a final outcome. |
| On hold | Paused because a colleague at the same company is already in talks (see §7) |
| Closed | Finished. Requires an outcome. |

**Closed outcomes:** Drive happened · Hired · Not hiring · No response · Wrong person · Company engaged via another contact.

**Rules:**
- The officer can move a contact to **any** status at any time (e.g. someone replies straight to the connection note → Request sent to Replied). No enforced sequence.
- Every status change is recorded with time and who made it (needed for history and the dashboard).

## 6. Follow-up reminders

Kept deliberately minimal.

- **No-reply rule** (applies when status is Messaged and there's no reply):
  - Reminder 1: 5 days after the officer's last message.
  - Officer nudges on LinkedIn and taps **"Nudged"** (counts as a new message).
  - Reminder 2: 10 days after nudge 1.
  - After nudge 2, if still no reply 10 days later → app sets **Closed – No response** automatically. Officer can reopen.
  - Maximum two nudges.
- **Manual date:** every contact has a **"Follow up on"** date the officer can set (e.g. "reach out after Diwali"). A manual date always overrides the automatic rule.
- **Stale requests:** a contact in **Request sent** for more than 21 days is hidden from the default list (still searchable, shown under a "Stale" filter). No reminders. Requests are never withdrawn.
- **On hold** and **Closed** contacts get no reminders.

## 7. Companies

Company is its own record, not just text on a contact. Several contacts can belong to one company.

- Company page: list of its contacts and their statuses.
- When any contact at a company moves to **Moved offline**, the app **suggests** putting the company's other open contacts **On hold**. The officer confirms (nothing happens automatically).
- When that contact is later Closed as Not hiring or No response, the app suggests reopening the on-hold contacts.
- When extraction gives a company name close to an existing one ("Infosys Ltd" vs "Infosys"), suggest the existing company; the officer confirms.

## 8. Duplicates

- Profile URL is the unique key. Normalise it (lowercase, strip query string and trailing slash) before comparing.
- At upload, if name + company match an existing contact, flag it as a likely duplicate for the officer.
- If a duplicate is confirmed, keep one contact and record "also uploaded by <user>".

## 9. Messages (optional log)

The officer may paste messages into a contact's timeline. Each entry: direction (sent / received), text, date, logged by. Logging is optional; status changes alone are enough to use the app.

## 10. Interfaces

### 10.1 Web app (laptop; office network or VPN)

Screens, nothing more:
1. **Login**
2. **Today** (officer's home): follow-ups due today/overdue, and New contacts to process.
3. **Contacts**: table with search and filters (status, company, uploader, stale). Click → contact page.
4. **Contact page**: extracted fields (editable), screenshot, "Search on LinkedIn" link, profile URL field, status buttons, "Follow up on" date, message timeline, status history.
5. **Companies**: list → company page with its contacts.
6. **Upload**: drag-and-drop multiple screenshots; shows extraction results.
7. **My screenshots** (uploaders): their uploads and current status of each contact.
8. **Dashboard**: total contacted, replied, moved offline, closed by outcome; counts by status; simple filter by month. Plus count of pending connection requests.
9. **Admin**: users, roles, Telegram invite codes.

Must be usable on a phone browser too (responsive), even though phones mainly use the bot.

### 10.2 Telegram bot (phones, from anywhere)

Runs with **long polling** from the office server (no inbound connections needed).

**Linking:** admin generates an invite code in the web app; the user sends `/start <code>` to the bot. Only linked users can use it; ignore everyone else.

**Uploader (HoD):**
- Send one or more screenshots → bot replies with what it extracted, e.g. "Added: Priya Sharma, Talent Acquisition Lead @ Infosys".
- `/status` → their recent uploads and current status.

**Officer:**
- Daily message at 9:30 AM IST: follow-ups due + count of New contacts.
- `/today` → same list on demand.
- Each contact card shows name, designation, company, current status, profile link (opens LinkedIn app), and buttons: **Request sent · Connected · Messaged · Nudged · Replied · Moved offline · Close · Snooze 3 days**.
- **Log reply** button → bot asks for text → saved to the timeline.
- Close asks for the outcome via buttons. Moved offline asks for a short note.

Web app and bot use the same backend API. An action on one is instantly visible on the other.

**Notifications (added later, officer only, not the HoD):** the 9:30 AM Today list, and screenshots the HoD sent once they've been read (one notice per batch). Each shows under a bell in the web app, as a phone notification in the Android app (checked every 15 minutes while the phone can reach the server), and by email through Gmail SMTP if set up.

## 11. Screenshot extraction

- Vision LLM served by **Ollama on PARAM Shavak** (shared HPC; GPU availability varies). Default model: a ~7B vision model (e.g. Qwen2.5-VL 7B). Endpoint and model name come from config.
- Output: JSON list of `{name, designation, company}` per person found, plus a confidence flag if the image is unclear.
- If the LLM is unavailable or times out: save the upload, mark it "pending extraction", retry in the background. The officer can always enter fields by hand.
- Store original screenshots on disk; keep them linked to the contact.

## 12. Deployment

- **App server:** small always-on machine/VM on the office network. Runs backend, database, frontend and Telegram bot.
- **LLM:** separate, on PARAM Shavak, called over the internal network. The tracker must keep working if the LLM is down.
- **Access:** laptops via office network or C-DAC VPN. Phones via the Telegram bot.
- Everything free/open-source. No paid APIs.

## 13. Future (not in v1)

- Many uploaders (role already exists; just add users).
- Uploaders adding a short note with a screenshot ("they hired from us last year").

## 14. Open items to confirm before deploying

- IT: VPN access for HoD and officer laptops; a VM/machine for the app server; outbound HTTPS to api.telegram.org from that server.
- PARAM Shavak: how much GPU can be used, and whether a long-running Ollama service is allowed.
