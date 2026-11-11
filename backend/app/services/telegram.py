"""What the Telegram bot says and does, without any Telegram library code (bot.py is the thin glue).
Every action goes through the same services as the web app, so both always agree."""
import os
import secrets
from dataclasses import dataclass, field
from datetime import timedelta
from html import escape

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models import OUTCOMES, Contact, TelegramInvite, Upload, User, now
from . import contacts as svc
from .contacts import ServiceError

BOT_USERNAME = os.environ.get("TELEGRAM_BOT_USERNAME", "").lstrip("@")
INVITE_DAYS = 7
CARDS_PER_MESSAGE_RUN = 10  # ponytail: rest are on the web app; page through them if officers ask
SNOOZE = timedelta(days=3)
STAFF = ("admin", "officer")

# Button = (label, callback data) or (label, "https://...") for a link button.
Button = tuple[str, str]
STATUS_CODES = {"rs": "Request sent", "co": "Connected", "me": "Messaged", "re": "Replied"}


# ---- Linking ----

def create_invite(db: Session, user: User) -> TelegramInvite:
    alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"  # no 0/O, 1/I: easy to type from a screen
    invite = TelegramInvite(code="".join(secrets.choice(alphabet) for _ in range(8)), user_id=user.id, created_at=now())
    db.add(invite)
    db.commit()
    return invite


def invite_link(code: str) -> str | None:
    return f"https://t.me/{BOT_USERNAME}?start={code}" if BOT_USERNAME else None


def link_chat(db: Session, chat_id: int, code: str) -> User | None:
    """/start <code>: link this chat to the code's user. None if the code is wrong, used or expired."""
    invite = db.get(TelegramInvite, code.strip().upper())
    if not invite or invite.used_at or svc._utc(invite.created_at) < now() - timedelta(days=INVITE_DAYS):
        return None
    user = db.get(User, invite.user_id)
    if not user or not user.is_active:
        return None
    for other in db.scalars(select(User).where(User.telegram_chat_id == chat_id, User.id != user.id)):
        other.telegram_chat_id = None  # one chat = one user
    db.flush()
    user.telegram_chat_id = chat_id
    invite.used_at = now()
    db.commit()
    return user


def user_for_chat(db: Session, chat_id: int) -> User | None:
    """Only linked, active users may use the bot; everyone else is ignored."""
    return db.scalar(select(User).where(User.telegram_chat_id == chat_id, User.is_active))


# ---- Messages ----

def upload_summary(db: Session, upload_id: int) -> str:
    """Reply after a screenshot was sent: who was added, or why not."""
    upload = db.get(Upload, upload_id)
    if upload.extraction_status == "pending":
        return "Saved. The screenshot reader is offline right now; it will be read automatically. Check /status later."
    if upload.extraction_status == "failed":
        return f"Saved, but I couldn't read it: {upload.error}. The officer will enter it by hand."
    lines = [f"Added: {c.name}" + (f", {c.designation}" if c.designation else "") + f" @ {c.company.name}"
             for c in upload.contacts]
    if upload.unclear:
        lines.append("(The screenshot was unclear; the officer will check the details.)")
    return "\n".join(lines)


def status_message(db: Session, user: User) -> str:
    """Uploader's /status: their recent uploads and where each person is now."""
    uploads = db.scalars(select(Upload).where(Upload.uploaded_by == user.id).order_by(Upload.id.desc()).limit(10)).all()
    if not uploads:
        return "You haven't sent any screenshots yet. Just send one here."
    out = []
    for u in uploads:
        day = svc.ist_date(u.created_at).strftime("%d %b")
        if u.extraction_status == "pending":
            out.append(f"{day}: waiting to be read")
        elif not u.contacts:
            out.append(f"{day}: couldn't be read; the officer will enter it by hand")
        for c in u.contacts:
            status = c.status + (f" – {c.closed_outcome}" if c.closed_outcome else "")
            out.append(f"{day}: {c.name} @ {c.company.name} – {status}")
    return "\n".join(out)


def today_header(db: Session) -> tuple[str, list[Contact]]:
    lists = svc.today_lists(db)
    due, new, mine = lists["due"], len(lists["new"]), len(lists["your_move"])
    text = (f"{len(due)} follow-up{'s' if len(due) != 1 else ''} due" if due else "No follow-ups due today") + \
        (f", {mine} waiting on your move" if mine else "") + \
        f", {new} new contact{'s' if new != 1 else ''} to process."
    if len(due) > CARDS_PER_MESSAGE_RUN:
        text += f"\nShowing the first {CARDS_PER_MESSAGE_RUN}; the rest are on the Today page of the web app."
    return text, due[:CARDS_PER_MESSAGE_RUN]


def card(c: Contact) -> tuple[str, list[list[Button]]]:
    """A contact card: who, where, status, why it's due, profile link, and action buttons (SPEC §10.2)."""
    status = c.status + (f" – {c.closed_outcome}" if c.closed_outcome else "")
    if c.status == "Messaged":
        status += f" (nudged {c.nudge_count} of 2)"
    lines = [f"<b>{escape(c.name)}</b>",
             escape(" @ ".join(x for x in (c.designation, c.company.name) if x)),
             f"Status: {escape(status)}"]
    if c.next_reminder_on and c.next_reminder_on <= svc.today_ist():
        lines.append(escape("Why now: " + ("follow-up date you set" if c.follow_up_on else
                                           "no reply yet, time to nudge on LinkedIn")))
    elif c.follow_up_on:
        lines.append(f"Follow up on {c.follow_up_on:%d %b %Y}")
    if c.offline_note:
        lines.append(f"Offline note: {escape(c.offline_note)}")
    i = c.id
    buttons = [
        [("Open LinkedIn profile", c.profile_url) if c.profile_url else ("Search on LinkedIn", c.search_url)],
        [("Request sent", f"s:{i}:rs"), ("Connected", f"s:{i}:co")],
        [("Messaged", f"s:{i}:me"), ("Nudged", f"n:{i}")],
        [("Replied", f"s:{i}:re"), ("Moved offline", f"m:{i}")],
        [("Close", f"c:{i}"), ("Snooze 3 days", f"z:{i}")],
        [("Log reply", f"l:{i}")],
    ]
    return "\n".join(lines), buttons


def outcome_buttons(contact_id: int) -> list[list[Button]]:
    return [[(o, f"o:{contact_id}:{n}")] for n, o in enumerate(OUTCOMES)] + [[("Cancel", f"v:{contact_id}")]]


def _suggestion_message(db: Session, c: Contact, from_status: str) -> tuple[str, list[list[Button]]] | None:
    s = svc.suggestion_after(db, c, from_status)
    if not s:
        return None
    names = ", ".join(x.name for x in s["contacts"])
    if s["kind"] == "hold":
        text = f"{c.name} is now talking offline. Put the other open contacts at {c.company.name} on hold? ({names})"
        yes = "Put on hold"
    else:
        text = f"Nobody at {c.company.name} is in talks any more. Reopen the contacts that were on hold? ({names})"
        yes = "Reopen them"
    return escape(text), [[(yes, f"g:{c.id}:{s['kind']}"), ("Not now", "x")]]


# ---- Button presses and typed answers ----

@dataclass
class Result:
    card: Contact | None = None                 # redraw the pressed card with this contact
    buttons: list[list[Button]] | None = None   # ...or just swap its buttons (Close -> outcomes)
    toast: str | None = None                    # short pop-up on the button
    ask: tuple[str, int] | None = None          # wait for the user's next text: ("offline"|"reply", contact_id)
    messages: list[tuple[str, list[list[Button]] | None]] = field(default_factory=list)  # extra messages to send


def press(db: Session, user: User, data: str) -> Result:
    """Handle a card button. Errors come back as a toast, never an exception."""
    if user.role not in STAFF:
        return Result(toast="Only the officer can do that.")
    kind, *rest = data.split(":")
    if kind == "x":
        return Result(toast="OK")
    c = db.get(Contact, int(rest[0]))
    if not c:
        return Result(toast="That contact no longer exists.")
    before = c.status
    try:
        if kind == "s":
            svc.change_status(db, c, STATUS_CODES[rest[1]], user)
            return Result(card=c, toast=f"Now: {c.status}")
        if kind == "n":
            svc.nudge(db, c, user)
            return Result(card=c, toast=f"Nudge {c.nudge_count} of 2 noted")
        if kind == "z":
            svc.set_follow_up(db, c, svc.today_ist() + SNOOZE)
            return Result(card=c, toast=f"Snoozed until {c.follow_up_on:%d %b}")
        if kind == "c":
            return Result(buttons=outcome_buttons(c.id))
        if kind == "v":
            return Result(card=c)
        if kind == "o":
            svc.change_status(db, c, "Closed", user, outcome=OUTCOMES[int(rest[1])])
            extra = _suggestion_message(db, c, before)
            return Result(card=c, toast=f"Closed – {c.closed_outcome}", messages=[extra] if extra else [])
        if kind == "m":
            return Result(ask=("offline", c.id), messages=[(
                f"Send a short note for {escape(c.name)} (e.g. \"Shared HR email\"), or /cancel.", None)])
        if kind == "l":
            return Result(ask=("reply", c.id), messages=[(
                f"Paste {escape(c.name)}'s reply, or /cancel.", None)])
        if kind == "g":
            ids = [x.id for x in svc.suggestion_contacts(db, c, rest[1])]
            n = svc.put_on_hold(db, ids, user) if rest[1] == "hold" else svc.reopen(db, ids, user)
            return Result(toast=f"{'Put on hold' if rest[1] == 'hold' else 'Reopened'}: {n}",
                          messages=[(f"Done: {n} contact{'s' if n != 1 else ''} "
                                     f"{'put on hold' if rest[1] == 'hold' else 'reopened'}.", None)])
    except ServiceError as e:
        db.rollback()
        return Result(toast=str(e))
    return Result(toast="Unknown button")


def answer(db: Session, user: User, asked: tuple[str, int], text: str) -> list[tuple[str, list[list[Button]] | None]]:
    """The user's text after Moved offline / Log reply. Returns messages to send (incl. the updated card)."""
    what, contact_id = asked
    c = db.get(Contact, contact_id)
    if not c or user.role not in STAFF:
        return [("That contact no longer exists.", None)]
    before = c.status
    try:
        if what == "offline":
            svc.change_status(db, c, "Moved offline", user, note=text)
            extra = _suggestion_message(db, c, before)
            return [card(c)] + ([extra] if extra else [])
        svc.add_interaction(db, c, user, "received", text)
        return [("Reply saved to the timeline.", None), card(c)]
    except ServiceError as e:
        db.rollback()
        return [(escape(str(e)), None)]
