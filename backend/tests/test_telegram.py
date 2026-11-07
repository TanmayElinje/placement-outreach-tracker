"""Telegram bot logic (app.services.telegram): linking, cards, buttons, typed answers. No Telegram needed."""
from datetime import timedelta

import pytest
from fastapi.testclient import TestClient

from app.db import get_db
from app.main import app
from app.models import now
from app.services import contacts as svc
from app.services import extraction
from app.services import telegram as tg
from app.services import uploads
from app.services.extraction import Person
from app.services.users import create_user, update_user

CHAT = 555000111


# ---- linking ----

def test_invite_links_chat_once(db, hod):
    code = tg.create_invite(db, hod).code
    assert len(code) == 8 and tg.user_for_chat(db, CHAT) is None  # unlinked chats are ignored
    assert tg.link_chat(db, CHAT, code.lower()).id == hod.id  # case doesn't matter
    assert tg.user_for_chat(db, CHAT).id == hod.id
    assert tg.link_chat(db, 999, code) is None  # single use


def test_bad_or_expired_code(db, hod):
    assert tg.link_chat(db, CHAT, "NOPE1234") is None
    invite = tg.create_invite(db, hod)
    invite.created_at = now() - timedelta(days=8)
    db.commit()
    assert tg.link_chat(db, CHAT, invite.code) is None


def test_chat_moves_to_new_user_and_inactive_ignored(db, hod, officer):
    tg.link_chat(db, CHAT, tg.create_invite(db, hod).code)
    tg.link_chat(db, CHAT, tg.create_invite(db, officer).code)
    assert tg.user_for_chat(db, CHAT).id == officer.id and hod.telegram_chat_id is None
    update_user(db, officer, {"is_active": False})
    assert tg.user_for_chat(db, CHAT) is None


# ---- cards and buttons ----

@pytest.fixture
def contact(db, officer):
    return svc.create_contact(db, officer, "Priya <b>Sharma</b>", "Infosys", "TA Lead")


def all_buttons(buttons):
    return [b for row in buttons for b in row]


def test_card(db, contact):
    text, buttons = tg.card(contact)
    assert "Priya &lt;b&gt;Sharma&lt;/b&gt;" in text and "TA Lead @ Infosys" in text and "Status: New" in text
    labels = [label for label, _ in all_buttons(buttons)]
    assert labels == ["Search on LinkedIn", "Request sent", "Connected", "Messaged", "Nudged", "Replied",
                      "Moved offline", "Close", "Snooze 3 days", "Log reply"]
    assert all(len(v.encode()) <= 64 for _, v in all_buttons(buttons) if not v.startswith("http"))
    contact.profile_url = "https://www.linkedin.com/in/priya"
    assert tg.card(contact)[1][0] == [("Open LinkedIn profile", "https://www.linkedin.com/in/priya")]


def test_status_nudge_snooze_buttons(db, officer, contact):
    i = contact.id
    r = tg.press(db, officer, f"s:{i}:me")
    assert r.card is contact and contact.status == "Messaged" and r.toast == "Now: Messaged"
    assert contact.history[-1].changed_by == officer.id  # same history as the web app
    tg.press(db, officer, f"n:{i}")
    assert contact.nudge_count == 1 and "nudged 1 of 2" in tg.card(contact)[0]
    r = tg.press(db, officer, f"z:{i}")
    assert contact.follow_up_on == svc.today_ist() + timedelta(days=3) and r.toast.startswith("Snoozed until")


def test_error_becomes_toast(db, officer, contact):
    r = tg.press(db, officer, f"n:{contact.id}")  # not Messaged
    assert r.toast == "Nudged is only for contacts in Messaged" and r.card is None


def test_uploader_cannot_press(db, hod, contact):
    assert tg.press(db, hod, f"s:{contact.id}:me").toast == "Only the officer can do that."
    assert contact.status == "New"


def test_close_asks_outcome_then_suggests_reopen(db, officer, contact):
    other = svc.create_contact(db, officer, "Ravi", "Infosys")
    svc.change_status(db, contact, "Moved offline", officer, note="x")
    svc.put_on_hold(db, [other.id], officer)

    r = tg.press(db, officer, f"c:{contact.id}")
    assert r.card is None and [b[0][0] for b in r.buttons][:2] == ["Drive happened", "Hired"]
    assert contact.status == "Moved offline"  # nothing yet
    r = tg.press(db, officer, f"o:{contact.id}:2")  # Not hiring
    assert (contact.status, contact.closed_outcome) == ("Closed", "Not hiring")
    (text, buttons), = r.messages
    assert "Reopen" in text and buttons[0][0] == ("Reopen them", f"g:{contact.id}:reopen")

    r = tg.press(db, officer, f"g:{contact.id}:reopen")
    assert other.status == "New" and r.toast == "Reopened: 1"


def test_cancel_close_redraws_card(db, officer, contact):
    assert tg.press(db, officer, f"v:{contact.id}").card is contact


def test_moved_offline_asks_note_then_suggests_hold(db, officer, contact):
    other = svc.create_contact(db, officer, "Ravi", "Infosys")
    r = tg.press(db, officer, f"m:{contact.id}")
    assert r.ask == ("offline", contact.id) and contact.status == "New"

    msgs = tg.answer(db, officer, r.ask, "Shared HR email")
    assert contact.status == "Moved offline" and contact.offline_note == "Shared HR email"
    assert "Offline note: Shared HR email" in msgs[0][0]
    assert msgs[1][1][0][0] == ("Put on hold", f"g:{contact.id}:hold")
    tg.press(db, officer, f"g:{contact.id}:hold")
    assert other.status == "On hold"


def test_moved_offline_empty_note_rejected(db, officer, contact):
    (msg, _), = tg.answer(db, officer, ("offline", contact.id), "   ")
    assert "short note" in msg and contact.status == "New"


def test_log_reply(db, officer, contact):
    svc.change_status(db, contact, "Messaged", officer)
    r = tg.press(db, officer, f"l:{contact.id}")
    assert r.ask == ("reply", contact.id)
    tg.answer(db, officer, r.ask, "Please send CVs")
    assert [(i.direction, i.text) for i in contact.interactions] == [("received", "Please send CVs")]
    assert contact.next_reminder_on is None  # reply stops the no-reply reminders


def test_today_header(db, officer, contact):
    text, due = tg.today_header(db)
    assert text == "No follow-ups due today, 1 new contact to process." and due == []
    svc.set_follow_up(db, contact, svc.today_ist())
    text, due = tg.today_header(db)
    assert text.startswith("1 follow-up due") and due == [contact]
    assert "Why now: follow-up date you set" in tg.card(contact)[0]


# ---- uploader ----

def test_upload_summary_and_status(db, hod, monkeypatch, tmp_path):
    monkeypatch.setattr(uploads, "UPLOAD_DIR", tmp_path)
    png = b"\x89PNG\r\n\x1a\n" + b"0" * 10
    monkeypatch.setattr(extraction, "extract", lambda img: ([Person("Priya", "TA Lead", "Infosys")], False))
    up = uploads.save_upload(db, hod, png, source="telegram")
    uploads.process(db, up)
    assert tg.upload_summary(db, up.id) == "Added: Priya, TA Lead @ Infosys"
    assert up.source == "telegram"

    def down(img):
        raise extraction.LLMUnavailable("x")
    monkeypatch.setattr(extraction, "extract", down)
    up2 = uploads.save_upload(db, hod, png)
    uploads.process(db, up2)
    assert "offline" in tg.upload_summary(db, up2.id)

    lines = tg.status_message(db, hod).splitlines()
    assert lines[0].endswith("waiting to be read") and lines[1].endswith("Priya @ Infosys – New")


def test_admin_invite_endpoint(db, officer):
    admin = create_user(db, "Admin", "boss", "password1", "admin")
    app.dependency_overrides[get_db] = lambda: db
    client = TestClient(app)
    try:
        client.post("/api/auth/login", json={"username": "officer", "password": "password1"})
        assert client.post(f"/api/users/{officer.id}/telegram-invite").status_code == 403
        client.post("/api/auth/login", json={"username": "boss", "password": "password1"})
        code = client.post(f"/api/users/{officer.id}/telegram-invite").json()["code"]
        tg.link_chat(db, CHAT, code)
        users = {u["username"]: u for u in client.get("/api/users").json()}
        assert users["officer"]["telegram_linked"] and not users["boss"]["telegram_linked"]
        assert client.post(f"/api/users/{officer.id}/telegram-unlink").json()["telegram_linked"] is False
        assert tg.user_for_chat(db, CHAT) is None
    finally:
        app.dependency_overrides.clear()
