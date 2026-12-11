"""The officer's notices: HoD screenshots (one per batch), the 09:30 list, the bell, the Android app's key."""
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import sessionmaker

from app.db import get_db
from app.main import app
from app.models import Notification
from app.services import extraction
from app.services import notifications as nsvc
from app.services import uploads as usvc
from app.services.contacts import ServiceError, create_contact
from app.services.extraction import Person
from app.services.users import update_user

PNG = b"\x89PNG\r\n\x1a\n" + b"0" * 20


@pytest.fixture(autouse=True)
def emails(tmp_path, monkeypatch):
    monkeypatch.setattr(usvc, "UPLOAD_DIR", tmp_path)
    sent = []
    monkeypatch.setattr(nsvc, "send_email", lambda to, text, link="": sent.append((to, text)))
    return sent


def notices(db):
    db.expire_all()
    return db.scalars(select(Notification).order_by(Notification.id)).all()


def test_hod_screenshots_make_one_notice(db, officer, hod, monkeypatch, emails):
    update_user(db, officer, {"email": " officer@example.com "})
    with pytest.raises(ServiceError):
        update_user(db, officer, {"email": "not an address"})
    answers = iter([([Person("Priya", "HR", "Infosys")], False), ([], False)])
    monkeypatch.setattr(extraction, "extract", lambda image: next(answers))
    a, b = usvc.save_upload(db, hod, PNG), usvc.save_upload(db, hod, PNG + b"1")
    usvc.save_upload(db, officer, PNG + b"2")  # the officer's own screenshots aren't announced to him
    factory = sessionmaker(db.get_bind())
    nsvc.screenshots_read(factory)
    assert notices(db) == []  # not read yet
    usvc.process(db, a)
    usvc.process(db, b)
    nsvc.screenshots_read(factory)
    nsvc.screenshots_read(factory)  # told once only
    [n] = notices(db)
    assert n.user_id == officer.id and n.link == "uploads"
    assert n.text == "HoD sent 2 screenshots: 1 new person, 1 couldn't be read (add those by hand).\n• Priya (Infosys)"
    assert emails == [(["officer@example.com"], n.text)]


def test_notice_comes_right_after_reading(db, officer, hod, monkeypatch):
    monkeypatch.setattr(extraction, "extract", lambda image: ([Person("Ravi", "HR", "TCS")], False))
    usvc.save_upload(db, hod, PNG)
    usvc.run_pending(sessionmaker(db.get_bind()))  # what the upload page and the scheduler call
    [n] = notices(db)
    assert n.text.startswith("HoD sent 1 screenshot: 1 new person.")


def test_daily_list(db, officer, emails):
    factory = sessionmaker(db.get_bind())
    nsvc.daily(factory)
    assert notices(db) == []  # nothing to do, nothing sent
    create_contact(db, officer, "Priya", "Infosys")
    nsvc.daily(factory)
    [n] = notices(db)
    assert n.link == "today" and "1 new contact" in n.text
    assert emails == [([], n.text)]  # no address set, so send_email sends nothing


def test_bell_and_app_key(db, officer, hod):
    nsvc.notify(db, "Hello", "today")
    app.dependency_overrides[get_db] = lambda: db
    client, phone = TestClient(app), TestClient(app)
    login = lambda u: client.post("/api/auth/login", json={"username": u, "password": "password1"})
    try:
        login("hod")
        assert client.get("/api/notifications").status_code == 403  # the HoD gets none
        login("officer")
        assert [(n["text"], n["read"]) for n in client.get("/api/notifications").json()] == [("Hello", False)]
        client.post("/api/notifications/read")
        assert client.get("/api/notifications").json()[0]["read"]

        got = client.post("/api/notifications/app-key").json()
        assert client.post("/api/notifications/app-key").json() == got  # same key each time
        assert phone.get("/api/notifications/app", headers={"X-App-Key": "wrong"}).status_code == 401
        nsvc.notify(db, "Second")
        key = {"X-App-Key": got["key"]}
        assert [n["text"] for n in phone.get(f"/api/notifications/app?after={got['after']}", headers=key).json()] == ["Second"]
        update_user(db, officer, {"password": "another-pass"})  # changing the password cuts the phone off
        assert phone.get("/api/notifications/app", headers=key).status_code == 401
    finally:
        app.dependency_overrides.clear()
