// Google Apps Script: the Telegram bot for sending screenshots from outside the office.
// It saves what the HoD sends into the Drive folder "Outreach inbox"; Shavak fetches from there every few
// minutes (backend/app/services/inbox.py). Telegram traffic never touches the office network.
// Set up: README "Screenshots from outside the office (Telegram + Google Drive)".
// Script properties: BOT_TOKEN, ALLOWED_CHATS (comma-separated chat numbers), KEY (long random text, same as
// DRIVE_INBOX_KEY on Shavak).
const P = PropertiesService.getScriptProperties();

// Run once from the editor: makes the folder and checks Telegram every minute.
function setup() {
  ScriptApp.getProjectTriggers().forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger("poll").timeBased().everyMinutes(1).create();
  folder();
}

function folder() {
  const it = DriveApp.getFoldersByName("Outreach inbox");
  return it.hasNext() ? it.next() : DriveApp.createFolder("Outreach inbox");
}

function tg(method, params) {
  const res = UrlFetchApp.fetch(`https://api.telegram.org/bot${P.getProperty("BOT_TOKEN")}/${method}`,
    { method: "post", contentType: "application/json", payload: JSON.stringify(params) });
  return JSON.parse(res.getContentText()).result;
}

function poll() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return;  // the previous run is still going
  try {
    const allowed = (P.getProperty("ALLOWED_CHATS") || "").split(",").map(s => s.trim());
    const saved = {};  // chat -> how many, for one reply per album
    for (const u of tg("getUpdates", { offset: Number(P.getProperty("OFFSET") || 0), allowed_updates: ["message"] })) {
      const m = u.message, chat = m && String(m.chat.id);
      if (!m) {
      } else if (!allowed.includes(chat)) {
        tg("sendMessage", { chat_id: chat, text: `This bot isn't set up for you yet. Your chat number is ${chat}; give it to the admin.` });
      } else {
        const doc = m.document && /^image\//.test(m.document.mime_type || "") ? m.document : null;
        const fileId = m.photo ? m.photo[m.photo.length - 1].file_id : doc && doc.file_id;
        if (fileId) {
          const path = tg("getFile", { file_id: fileId }).file_path;
          const blob = UrlFetchApp.fetch(`https://api.telegram.org/file/bot${P.getProperty("BOT_TOKEN")}/${path}`).getBlob();
          folder().createFile(blob.setName(`${u.update_id}-${path.split("/").pop()}`));
          saved[chat] = (saved[chat] || 0) + 1;
        } else {
          tg("sendMessage", { chat_id: chat, text: "Send LinkedIn screenshots and I'll pass them on to the tracker." });
        }
      }
      P.setProperty("OFFSET", String(u.update_id + 1));  // after saving: a failed download is retried next minute
    }
    for (const chat in saved) {
      const n = saved[chat];
      tg("sendMessage", { chat_id: chat, text: `Got ${n === 1 ? "it" : n + " screenshots"}. The tracker picks them up within a few minutes (when the office server is on).` });
    }
  } finally {
    lock.releaseLock();
  }
}

// Shavak calls this (deployed as a web app). {key} -> up to 10 files; {key, done: id} -> moves that file to the bin.
function doPost(e) {
  const req = JSON.parse(e.postData.contents);
  if (!P.getProperty("KEY") || req.key !== P.getProperty("KEY")) return json({ error: "wrong key" });
  const dir = folder();
  if (req.done) {
    const f = DriveApp.getFileById(req.done);
    if (f.getParents().next().getId() === dir.getId()) f.setTrashed(true);
    return json({ ok: true });
  }
  const files = [], it = dir.getFiles();
  while (it.hasNext() && files.length < 10) {
    const f = it.next();
    files.push({ id: f.getId(), name: f.getName(), data: Utilities.base64Encode(f.getBlob().getBytes()) });
  }
  return json({ files });
}

function json(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}
