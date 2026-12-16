"""Notices for the placement officer (not the HoD): the 9:30 AM Today list and screenshots the HoD sent.
Each one shows under the bell in the web app, on the Android app (which checks every 15 minutes while it can
reach the server), and by email when SMTP_HOST is set. Email trouble is logged, never raised."""
import logging
import os
import secrets
import smtplib
from email.message import EmailMessage

from sqlalchemy import select, update
from sqlalchemy.orm import Session

from ..db import SessionLocal
from ..models import Notification, Upload, User, now
from .contacts import today_lists

log = logging.getLogger(__name__)
SMTP_HOST = os.environ.get("SMTP_HOST", "")
SMTP_PORT = int(os.environ.get("SMTP_PORT") or 587)
SMTP_USER = os.environ.get("SMTP_USER", "")
SMTP_PASSWORD = os.environ.get("SMTP_PASSWORD", "")
APP_URL = os.environ.get("APP_URL", "").rstrip("/")  # for the link in emails; empty = no link
LISTED = 10  # people named in one notice; the rest are in the app


def notify(db: Session, text: str, link: str = ""):
    officers = db.scalars(select(User).where(User.role == "officer", User.is_active)).all()
    for user in officers:
        db.add(Notification(user_id=user.id, text=text, link=link))
    db.commit()
    send_email([u.email for u in officers if u.email], text, link)


def send_email(to: list[str], text: str, link: str = ""):
    if not (SMTP_HOST and to):
        return
    msg = EmailMessage()
    msg["Subject"] = text.splitlines()[0][:150]
    msg["From"] = SMTP_USER
    msg["To"] = ", ".join(to)
    msg.set_content(text + (f"\n\nOpen: {APP_URL}/#/{link}" if APP_URL else ""))
    try:
        with smtplib.SMTP(SMTP_HOST, SMTP_PORT, timeout=20) as smtp:
            smtp.starttls()
            smtp.login(SMTP_USER, SMTP_PASSWORD)
            smtp.send_message(msg)
    except (smtplib.SMTPException, OSError) as e:
        log.warning("Couldn't send the email %r: %s", msg["Subject"], e)


def _people(contacts) -> str:
    lines = [f"• {c.name} ({c.company.name})" for c in contacts[:LISTED]]
    if len(contacts) > LISTED:
        lines.append(f"…and {len(contacts) - LISTED} more")
    return "\n".join(lines)


def daily(session_factory=SessionLocal):
    """09:30 IST: the Today list. Nothing to do, nothing sent."""
    with session_factory() as db:
        lists = today_lists(db)
        if not any(lists.values()):
            return
        due, new, mine = lists["due"], len(lists["new"]), len(lists["your_move"])
        text = (f"{len(due)} follow-up{'s' if len(due) != 1 else ''} due" if due else "No follow-ups due today") + \
            (f", {mine} waiting on your move" if mine else "") + f", {new} new contact{'s' if new != 1 else ''} to process."
        notify(db, "Today: " + text + ("\n" + _people(due) if due else ""), "today")


def screenshots_read(session_factory=SessionLocal):
    """Screenshots the HoD sent that have been read since last time: one notice for the lot."""
    with session_factory() as db:
        ups = db.scalars(select(Upload).join(User, Upload.uploaded_by == User.id).where(
            User.role == "uploader", Upload.extraction_status != "pending", Upload.officer_told.is_(False))
            .order_by(Upload.id).with_for_update(of=Upload, skip_locked=True)).all()  # two at once: told once
        if not ups:
            return
        people = [c for u in ups for c in u.contacts]
        failed = sum(u.extraction_status == "failed" for u in ups)
        who = ", ".join(dict.fromkeys(u.uploader.name for u in ups))
        text = (f"{who} sent {len(ups)} screenshot{'s' if len(ups) != 1 else ''}: "
                f"{len(people)} new {'person' if len(people) == 1 else 'people'}"
                + (f", {failed} couldn't be read (add those by hand)" if failed else "") + ".")
        if people:
            text += "\n" + _people(people)
        for u in ups:
            u.officer_told = True
        notify(db, text, "uploads")


def recent(db: Session, user: User) -> list[Notification]:
    return list(db.scalars(select(Notification).where(Notification.user_id == user.id)
                           .order_by(Notification.id.desc()).limit(100)))  # ponytail: older ones aren't shown


def mark_read(db: Session, user: User):
    db.execute(update(Notification).where(Notification.user_id == user.id, Notification.read_at.is_(None))
               .values(read_at=now()))
    db.commit()


def app_key(db: Session, user: User) -> tuple[str, int]:
    """The Android app's key, and the newest notice so far (the app only shows newer ones)."""
    if not user.app_key:
        user.app_key = secrets.token_urlsafe(32)
        db.commit()
    newest = db.scalar(select(Notification.id).where(Notification.user_id == user.id)
                       .order_by(Notification.id.desc()).limit(1))
    return user.app_key, newest or 0


def for_app(db: Session, key: str, after: int) -> list[Notification] | None:
    """New notices for the Android app; None if the key isn't (or no longer) an active officer's."""
    user = db.scalar(select(User).where(User.app_key == key, User.is_active, User.role == "officer")) if key else None
    if not user:
        return None
    return list(db.scalars(select(Notification).where(Notification.user_id == user.id, Notification.id > after)
                           .order_by(Notification.id).limit(20)))
