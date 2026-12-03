"""Screenshots the HoD sends to the Telegram bot from outside the office. Shavak can't reach Telegram, so a
Google Apps Script (drive-inbox/Code.gs) runs that bot and keeps the files in a Drive folder; this fetches
them every 5 minutes. Off unless DRIVE_INBOX_URL is set."""
import base64
import logging
import os

import httpx
from sqlalchemy import select

from ..db import SessionLocal
from ..models import User
from .contacts import ServiceError
from .uploads import check_not_repeated, run_pending, save_upload

log = logging.getLogger(__name__)
URL = os.environ.get("DRIVE_INBOX_URL", "")
KEY = os.environ.get("DRIVE_INBOX_KEY", "")
USER = os.environ.get("DRIVE_INBOX_USER", "")  # whose uploads they become (the HoD's username)


def _call(**body) -> dict:
    # Apps Script answers with a redirect to the result.
    r = httpx.post(URL, json={"key": KEY, **body}, follow_redirects=True, timeout=120)
    r.raise_for_status()
    return r.json()


def pull(session_factory=SessionLocal, call=_call):
    if not URL:
        return
    got = 0
    try:
        with session_factory() as db:
            user = db.scalar(select(User).where(User.username == USER, User.is_active))
            if not user:
                log.error("DRIVE_INBOX_USER %r is not an active user; the Drive inbox isn't fetched", USER)
                return
            while files := (resp := call()).get("files"):
                for f in files:
                    try:
                        data = base64.b64decode(f["data"])
                        check_not_repeated(db, [(f["name"], data)])
                        save_upload(db, user, data, source="telegram")
                        got += 1
                    except ServiceError as e:  # not an image, or sent before: drop it
                        log.info("Skipped %s from the Drive inbox: %s", f["name"], e)
                    call(done=f["id"])
            if "error" in resp:
                log.error("The Drive inbox refused: %s (check DRIVE_INBOX_KEY)", resp["error"])
    except (httpx.HTTPError, ValueError) as e:
        log.warning("Couldn't reach the Drive inbox, trying again later: %s", e)
    if got:
        run_pending(session_factory)
