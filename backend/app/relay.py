"""The tracker from outside the office, through Google Drive (the same way as Abhilekh's student site).

Shavak is on the office network and takes no connections from outside. The website from outside lives on
Cloudflare Pages instead, and its one function (relay/relay.mjs) hands every request to Shavak through a Drive folder:

    browser -> Cloudflare function -> Drive folder -> this (polls it) -> Shavak's own API on localhost
            <- (polls the same file)              <- answer written into the same file

Shavak only ever connects out, to Google. Faster, when set up (RELAY_HUB_URL and RELAY_HUB_KEY): Shavak also keeps a
line open to Cloudflare (hub/hub.mjs) and answers what comes down it in a fraction of a second; Drive is then the
fallback, for when the line is down and for anything over 1 MiB. Each request is replayed against the tracker's own API, so logins, roles
and every rule work exactly as in the office. In the office nothing changes: the browser talks to Shavak directly.

    python -m app.relay setup TOKEN.json   once: create the Drive folder, print the settings for both sides
    python -m app.relay                    run (./local.sh start does, when RELAY_REQUESTS_FOLDER is set)
"""
import base64
import gzip
import json
import logging
import os
import sys
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone

import httpx
from http.cookiejar import CookieJar, DefaultCookiePolicy

log = logging.getLogger("relay")
DRIVE = "https://www.googleapis.com/drive/v3/files"
UPLOAD = "https://www.googleapis.com/upload/drive/v3/files"
# Request headers passed on to the API; the rest (Cloudflare's own) are dropped. Same list as in relay.mjs.
PASSED = ("cookie", "content-type", "x-session-user", "x-background", "x-app-key")
ORPHANED_AFTER = timedelta(minutes=2)  # a request the function stopped waiting for
PACKED_LIMIT = 4000  # Drive refuses descriptions somewhere past 5,000 characters


def pack(data: dict) -> str:
    return "z:" + base64.b64encode(gzip.compress(json.dumps(data).encode())).decode()


def unpack(text: str) -> dict:
    return json.loads(gzip.decompress(base64.b64decode(text[2:])))


def frame(details: dict, content: bytes) -> bytes:
    """A request or answer down the line: its details as JSON, then its content as it is (relay.mjs, frame())."""
    head = json.dumps(details).encode()
    return len(head).to_bytes(4, "big") + head + content


def unframe(data: bytes) -> tuple[dict, bytes]:
    size = int.from_bytes(data[:4], "big")
    return json.loads(data[4:4 + size]), data[4 + size:]


HUB_LIMIT = 1_000_000 - 4096  # Cloudflare's 1 MiB per message, less room for the details


def answer_hub(ws, lock: threading.Lock, message: bytes, api: httpx.Client) -> None:
    rid, (request, body) = message[:36], unframe(message[36:])
    try:
        details, content = forward(request, body or None, api)
    except Exception:  # noqa: BLE001 - the browser gets an answer either way
        log.exception("Request down the line failed")
        details, content = {"status": 502, "content_type": "application/json"}, b'{"detail": "Something went wrong. Try again."}'
    out = frame(details, content)
    if len(out) > HUB_LIMIT:
        out = frame({"too_big": True}, b"")  # the website asks again through Drive
    with lock:
        ws.send(rid + out)
    log.info("%s %s -> %s (line)", request.get("method", "?"), request.get("path", "?"), details["status"])


def serve_hub(url: str, key: str, api: httpx.Client) -> None:
    """Keep the line to Cloudflare open, and answer whatever comes down it. Reconnects by itself."""
    from websockets.sync.client import connect

    while True:
        try:
            with connect(url, additional_headers={"Authorization": f"Bearer {key}"}, max_size=2**21, open_timeout=20) as ws:
                log.info("Line to Cloudflare open: %s", url)
                lock = threading.Lock()
                with ThreadPoolExecutor(max_workers=8) as pool:
                    for message in ws:
                        if isinstance(message, bytes):
                            pool.submit(answer_hub, ws, lock, message, api)
        except Exception as e:  # noqa: BLE001 - offline, Cloudflare restarting: try again
            log.warning("Line to Cloudflare closed (%s), reopening in 5 s", e)
        time.sleep(5)


def allowed(method: str, path: str) -> bool:
    return (method in ("GET", "POST", "PUT", "PATCH", "DELETE") and path.startswith("/api/")
            and ".." not in path and "//" not in path and "\\" not in path)


def forward(request: dict, body: bytes | None, api: httpx.Client) -> tuple[dict, bytes]:
    """Replay one relayed request against the local API: the answer's details, and its content."""
    method, path = str(request.get("method", "")).upper(), str(request.get("path", ""))
    if not allowed(method, path):
        return {"status": 404, "content_type": "application/json"}, b'{"detail": "Not Found"}'
    headers = {k: str(v) for k, v in (request.get("headers") or {}).items() if k.lower() in PASSED}
    query = str(request.get("query", ""))
    resp = api.request(method, path + (f"?{query}" if query else ""), headers=headers, content=body)
    return ({"status": resp.status_code, "content_type": resp.headers.get("content-type", ""),
             "set_cookie": resp.headers.get_list("set-cookie")}, resp.content)


def api_client(url: str) -> httpx.Client:
    """The connection to the tracker's own API. It must never keep a cookie: one kept from somebody's login would
    go out with everybody else's requests. Each request carries only the cookies its own browser sent."""
    return httpx.Client(base_url=url, timeout=60, cookies=CookieJar(policy=DefaultCookiePolicy(allowed_domains=[])))


class Drive:
    """The handful of Drive calls the relay makes, as the account whose token it was given."""

    def __init__(self, token_file: str):
        self.creds = json.load(open(token_file, encoding="utf-8"))
        self.http = httpx.Client(timeout=60)
        self.token, self.until, self.lock = "", 0.0, threading.Lock()

    def _auth(self) -> dict:
        with self.lock:
            if time.monotonic() > self.until:
                resp = self.http.post("https://oauth2.googleapis.com/token", data={
                    "client_id": self.creds["client_id"], "client_secret": self.creds["client_secret"],
                    "refresh_token": self.creds["refresh_token"], "grant_type": "refresh_token"})
                resp.raise_for_status()
                self.token, self.until = resp.json()["access_token"], time.monotonic() + resp.json()["expires_in"] - 120
            return {"Authorization": f"Bearer {self.token}"}

    def _call(self, method: str, url: str, **kw) -> httpx.Response:
        resp = self.http.request(method, url, headers={**self._auth(), **kw.pop("headers", {})}, **kw)
        if resp.status_code >= 400 and not (method == "DELETE" and resp.status_code == 404):
            raise RuntimeError(f"Drive {resp.status_code}: {resp.text[:300]}")
        return resp

    def list(self, folder: str) -> list[dict]:
        return self._call("GET", DRIVE, params={"q": f"'{folder}' in parents and trashed = false", "pageSize": 200,
                                                "fields": "files(id,createdTime,appProperties,description)"}).json()["files"]

    def download(self, file_id: str) -> bytes:
        return self._call("GET", f"{DRIVE}/{file_id}", params={"alt": "media"}).content

    def answer(self, file_id: str, details: dict, content: bytes) -> None:
        """The answer into the request's own file, marked done in the same call, so the function never sees one
        without the other. Small text answers ride in the description; anything else is the file's content."""
        if details["content_type"].startswith(("application/json", "text/")):
            inline = pack({**details, "body": content.decode("utf-8", "replace")})
            if len(inline) <= PACKED_LIMIT:
                self._call("PATCH", f"{DRIVE}/{file_id}", json={"description": inline, "appProperties": {"done": "1", "inline": "1"}})
                return
        meta = json.dumps({"description": pack(details), "appProperties": {"done": "1", "inline": "0"}})
        self._call("PATCH", f"{UPLOAD}/{file_id}", params={"uploadType": "multipart"},
                   headers={"Content-Type": "multipart/related; boundary=relay-boundary"},
                   content=(f"--relay-boundary\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n{meta}\r\n"
                            "--relay-boundary\r\nContent-Type: application/octet-stream\r\n\r\n").encode()
                   + content + b"\r\n--relay-boundary--")

    def delete(self, file_id: str) -> None:
        self._call("DELETE", f"{DRIVE}/{file_id}")


def handle(drive: Drive, item: dict, api: httpx.Client) -> None:
    request = {}
    try:
        request = unpack(item["description"])
        body = drive.download(item["id"]) if (item.get("appProperties") or {}).get("body") == "1" else None
        details, content = forward(request, body, api)
    except Exception:  # noqa: BLE001 - the browser gets an answer either way
        log.exception("Relayed request failed")
        details, content = {"status": 502, "content_type": "application/json"}, b'{"detail": "Something went wrong. Try again."}'
    try:
        drive.answer(item["id"], details, content)
    except Exception:  # noqa: BLE001 - a pool thread must not die silently
        log.exception("Couldn't answer a relayed request")
    log.info("%s %s -> %s", request.get("method", "?"), request.get("path", "?"), details["status"])


def run_once(drive: Drive, folder: str, api: httpx.Client, pool, seen: set[str]) -> None:
    """Start on every new request; delete ones nobody is waiting for any more."""
    now = datetime.now(timezone.utc)
    files = drive.list(folder)
    for item in files:
        if now - datetime.fromisoformat(item["createdTime"].replace("Z", "+00:00")) > ORPHANED_AFTER:
            drive.delete(item["id"])
        elif item["id"] not in seen and (item.get("appProperties") or {}).get("done") != "1":
            seen.add(item["id"])
            pool.submit(handle, drive, item, api)
    seen.intersection_update(f["id"] for f in files)


def run_forever() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(message)s")
    logging.getLogger("httpx").setLevel(logging.WARNING)  # one line per request is ours, not two
    folder = os.environ["RELAY_REQUESTS_FOLDER"]
    drive, seen = Drive(os.environ["RELAY_TOKEN_FILE"]), set()
    api = api_client(os.environ["RELAY_API_URL"])
    log.info("Relay started: Drive folder %s -> %s", folder, api.base_url)
    if os.environ.get("RELAY_HUB_URL") and os.environ.get("RELAY_HUB_KEY"):
        threading.Thread(target=serve_hub, args=(os.environ["RELAY_HUB_URL"], os.environ["RELAY_HUB_KEY"], api), daemon=True).start()
    with ThreadPoolExecutor(max_workers=8) as pool:
        while True:
            try:
                run_once(drive, folder, api, pool, seen)
            except Exception:  # noqa: BLE001 - Google blips; keep going
                log.exception("Relay pass failed, trying again")
                time.sleep(5)
            time.sleep(1)


def setup(token_file: str) -> None:
    drive = Drive(token_file)
    folder = drive._call("POST", DRIVE, json={"name": "Outreach Tracker relay", "mimeType": "application/vnd.google-apps.folder"}).json()["id"]
    print(f"Add to .env on Shavak, then ./local.sh stop && ./local.sh start:\n\nRELAY_REQUESTS_FOLDER={folder}\n")
    print("Add to the Cloudflare Pages project (Settings > Variables and secrets), the Google ones as secrets:\n")
    print(f"RELAY_REQUESTS_FOLDER={folder}\nGOOGLE_CLIENT_ID={drive.creds['client_id']}")
    print(f"GOOGLE_CLIENT_SECRET={drive.creds['client_secret']}\nGOOGLE_REFRESH_TOKEN={drive.creds['refresh_token']}")


if __name__ == "__main__":
    setup(sys.argv[2]) if sys.argv[1:2] == ["setup"] else run_forever()
