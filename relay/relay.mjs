// Every request from outside the office, handed to Shavak through Google Drive (the same way as Abhilekh's
// student site). Runs as the Cloudflare Pages function functions/api/[[path]].js; standard web APIs only, so it
// also runs under node --test (relay.test.mjs).
//
// Shavak takes no connections from outside, so this never talks to it. It writes the request into a Drive folder;
// Shavak (backend/app/relay.py, which watches that folder) replays it against its own API and writes the answer
// into the same file; this hands the answer back to the browser.
//
// The small parts ride in the file's description, gzipped: a description write takes about a second, a content
// write two. A body that is files (screenshots) is the file's content, passed through untouched: Cloudflare's free
// plan allows a few milliseconds of processing per request, too few to re-encode a picture.
//
// Faster still, when set up: Shavak keeps a line open to Cloudflare (hub/hub.mjs) and requests go down that, in a
// fraction of a second. Drive stays for when the line is down, and for anything over Cloudflare's 1 MiB per message.
//
// Environment (printed by `./local.sh relay-setup` on Shavak):
// RELAY_REQUESTS_FOLDER, GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REFRESH_TOKEN; for the line, the HUB
// binding (to the outreach-hub Worker's Hub) and HUB_KEY.

const DRIVE = "https://www.googleapis.com/drive/v3/files";
const UPLOAD = "https://www.googleapis.com/upload/drive/v3/files";
// Request headers passed on. Same list as PASSED in relay.py, which checks again.
const PASSED = ["cookie", "content-type", "x-session-user", "x-background", "x-app-key"];
const MAX_BODY = 25 * 1024 * 1024; // about 20 screenshots in one go
// Often at first, when most answers come, then once a second: the free plan allows 50 outside calls per request.
const pollMs = (n) => (n < 20 ? 300 : 1000);

const squeeze = (data, how) => new Response(new Blob([data]).stream().pipeThrough(how)).arrayBuffer();
export async function pack(data) {
  let text = "";
  for (const b of new Uint8Array(await squeeze(JSON.stringify(data), new CompressionStream("gzip")))) text += String.fromCharCode(b);
  return "z:" + btoa(text);
}
export async function unpack(text) {
  const bytes = Uint8Array.from(atob(text.slice(2)), (c) => c.charCodeAt(0));
  return JSON.parse(new TextDecoder().decode(await squeeze(bytes, new DecompressionStream("gzip"))));
}

export const allowed = (method, path) => ["GET", "POST", "PUT", "PATCH", "DELETE"].includes(method)
  && path.startsWith("/api/") && !path.includes("..") && !path.includes("//") && !path.includes("\\");

// A request or an answer down the line: its details as JSON, then its content as it is.
export function frame(details, content) {
  const head = new TextEncoder().encode(JSON.stringify(details));
  const out = new Uint8Array(4 + head.length + (content?.byteLength ?? 0));
  new DataView(out.buffer).setUint32(0, head.length);
  out.set(head, 4);
  if (content?.byteLength) out.set(new Uint8Array(content), 4 + head.length);
  return out;
}
export function unframe(bytes) {
  const size = new DataView(bytes.buffer, bytes.byteOffset).getUint32(0);
  return [JSON.parse(new TextDecoder().decode(bytes.subarray(4, 4 + size))), bytes.subarray(4 + size)];
}
const HUB_LIMIT = 1_000_000 - 4096; // Cloudflare's 1 MiB per message, less room for the details

/** The answer, as the browser gets it, whichever way it came. */
function answered(answer, content) {
  const out = new Headers({ "Content-Type": answer.content_type || "application/json",
    // A screenshot never changes: kept by the browser, so it comes through once.
    "Cache-Control": answer.content_type?.startsWith("image/") ? "private, max-age=604800" : "no-store" });
  for (const cookie of answer.set_cookie ?? []) out.append("Set-Cookie", cookie);
  return new Response(answer.status === 204 ? null : content, { status: answer.status, headers: out });
}

/** Down Shavak's open line; null if there's no line, or the answer is too big for it (then Drive takes it). */
async function viaHub(env, request, body) {
  if (!env.HUB || (body?.byteLength ?? 0) > HUB_LIMIT) return null;
  try {
    const got = await env.HUB.get(env.HUB.idFromName("shavak")).fetch("https://hub/request", { method: "POST", body: frame(request, body) });
    if (!got.ok) return null;
    const [answer, content] = unframe(new Uint8Array(await got.arrayBuffer()));
    return answer.too_big ? null : answered(answer, content);
  } catch (err) {
    console.error("relay: the line to Shavak failed, using Drive", err);
    return null;
  }
}

const reply = (status, detail) => new Response(JSON.stringify({ detail }), {
  status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
});

let cached = { token: null, until: 0 };
async function accessToken(env, http, now) {
  if (cached.token && now() < cached.until) return cached.token;
  const resp = await http("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET,
      refresh_token: env.GOOGLE_REFRESH_TOKEN, grant_type: "refresh_token" }),
  });
  if (!resp.ok) throw new Error(`token ${resp.status}`);
  const data = await resp.json();
  cached = { token: data.access_token, until: now() + (data.expires_in - 120) * 1000 };
  return cached.token;
}

export async function relay(req, deps = {}) {
  const { env, fetch: http = fetch, now = Date.now, waitMs = 20000 } = deps;
  const sleep = deps.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  const started = now();
  const url = new URL(req.url);
  if (!allowed(req.method, url.pathname)) return reply(404, "Not Found");
  const body = ["GET", "DELETE"].includes(req.method) ? null : await req.arrayBuffer();
  if (body && body.byteLength > MAX_BODY) return reply(413, "Too much to send from outside the office in one go. Send fewer screenshots at a time.");

  const headers = {};
  for (const name of PASSED) if (req.headers.get(name)) headers[name] = req.headers.get(name);
  const request = { method: req.method, path: url.pathname, query: url.search.slice(1), headers };
  const fast = await viaHub(env, request, body);
  if (fast) return fast;
  const meta = { name: `req-${crypto.randomUUID()}`, parents: [env.RELAY_REQUESTS_FOLDER],
    description: await pack(request),
    appProperties: { body: body?.byteLength ? "1" : "0" } };

  let token, id;
  try {
    token = await accessToken(env, http, now);
    const created = body?.byteLength
      ? await http(`${UPLOAD}?uploadType=multipart&fields=id`, {
          method: "POST",
          headers: { Authorization: `Bearer ${token}`, "Content-Type": "multipart/related; boundary=relay-boundary" },
          body: new Blob([`--relay-boundary\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n`
            + "--relay-boundary\r\nContent-Type: application/octet-stream\r\n\r\n", body, "\r\n--relay-boundary--"]),
        })
      : await http(`${DRIVE}?fields=id`, {
          method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify(meta),
        });
    if (!created.ok) throw new Error(`create ${created.status}`);
    id = (await created.json()).id;
  } catch (err) {
    console.error("relay: could not hand the request over", err);
    return reply(503, "Can't reach the tracker just now. Try again in a minute.");
  }

  const auth = { headers: { Authorization: `Bearer ${token}` } };
  const remove = () => http(`${DRIVE}/${id}`, { method: "DELETE", ...auth }).catch(() => {});
  for (let n = 0; now() - started < waitMs; n++) {
    await sleep(pollMs(n));
    const got = await http(`${DRIVE}/${id}?fields=appProperties,description`, auth);
    if (!got.ok) continue;
    const file = await got.json();
    if (file.appProperties?.done !== "1") continue;
    const answer = await unpack(file.description);
    const content = file.appProperties.inline === "1" ? answer.body : await (await http(`${DRIVE}/${id}?alt=media`, auth)).arrayBuffer();
    await remove();
    return answered(answer, content);
  }
  await remove();
  return reply(504, "The tracker is taking a while to answer. Try again in a minute.");
}
