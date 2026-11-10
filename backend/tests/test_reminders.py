"""Reminder rules (SPEC §6) and company suggestions (SPEC §7), walked through with a fake clock."""
from datetime import date, datetime, timedelta, timezone

import pytest

from app import models
from app.services import contacts as svc

DAY0 = date(2026, 1, 1)


class Clock:
    """Fake 'now'. Default time of day is 10:00 IST (04:30 UTC)."""
    def __init__(self):
        self.t = datetime(2026, 1, 1, 4, 30, tzinfo=timezone.utc)

    def day(self, n: int, hour_utc: int = 4, minute: int = 30):
        self.t = datetime.combine(DAY0 + timedelta(days=n), datetime.min.time(), timezone.utc).replace(
            hour=hour_utc, minute=minute)

    def __call__(self):
        return self.t


@pytest.fixture
def clock(monkeypatch):
    c = Clock()
    monkeypatch.setattr(svc, "now", c)
    monkeypatch.setattr(models, "now", c)
    return c


def d(n: int) -> date:
    return DAY0 + timedelta(days=n)


@pytest.fixture
def messaged(db, officer, clock):
    """A contact the officer messaged on day 0."""
    c = svc.create_contact(db, officer, "Priya", "Infosys")
    svc.change_status(db, c, "Messaged", officer)
    return c


def due_ids(db):
    return [c.id for c in svc.today_lists(db)["due"]]


# ---- the no-reply rule, start to finish ----

def test_full_walk_nudge1_nudge2_autoclose(db, officer, clock, messaged):
    c = messaged
    assert (c.next_reminder_on, c.auto_close_on, c.nudge_count) == (d(5), None, 0)

    clock.day(4)
    assert due_ids(db) == []
    clock.day(5)
    assert due_ids(db) == [c.id]  # reminder 1: 5 days after the message
    clock.day(7)
    assert due_ids(db) == [c.id]  # still there (overdue) until he acts

    svc.nudge(db, c, officer)  # nudge 1 on day 7
    assert (c.nudge_count, c.next_reminder_on, c.auto_close_on) == (1, d(17), None)
    assert due_ids(db) == []
    clock.day(17)
    assert due_ids(db) == [c.id]  # reminder 2: 10 days after nudge 1

    svc.nudge(db, c, officer)  # nudge 2 on day 17: no more reminders, auto-close in 10 days
    assert (c.nudge_count, c.next_reminder_on, c.auto_close_on) == (2, None, d(27))
    assert due_ids(db) == []

    clock.day(26)
    assert svc.auto_close_due(db) == 0
    clock.day(27)
    assert svc.auto_close_due(db) == 1
    assert (c.status, c.closed_outcome, c.auto_close_on) == ("Closed", "No response", None)
    last = c.history[-1]
    assert (last.from_status, last.to_status, last.changed_by, last.changed_by_name) == \
        ("Messaged", "Closed", None, None)  # done by the app
    assert [i.text for i in c.interactions] == ["Nudged (1 of 2)", "Nudged (2 of 2)"]
    assert svc.auto_close_due(db) == 0  # nothing left to close

    # Officer reopens: a fresh message, the clock starts again from zero nudges.
    clock.day(30)
    svc.change_status(db, c, "Messaged", officer)
    assert (c.nudge_count, c.next_reminder_on, c.closed_outcome) == (0, d(35), None)


def test_nudge_limits(db, officer, clock, messaged):
    svc.nudge(db, messaged, officer)
    svc.nudge(db, messaged, officer)
    with pytest.raises(svc.ServiceError):
        svc.nudge(db, messaged, officer)  # max two nudges
    other = svc.create_contact(db, officer, "Ravi", "TCS")
    with pytest.raises(svc.ServiceError):
        svc.nudge(db, other, officer)  # only Messaged contacts can be nudged


def test_reminder_uses_ist_date(db, officer, clock):
    clock.day(0, hour_utc=20)  # 01:30 IST on day 1
    c = svc.create_contact(db, officer, "Priya", "Infosys")
    svc.change_status(db, c, "Messaged", officer)
    assert c.next_reminder_on == d(6)


def test_reply_stops_reminders_and_autoclose(db, officer, clock, messaged):
    svc.nudge(db, messaged, officer)
    svc.nudge(db, messaged, officer)
    assert messaged.auto_close_on == d(10)
    clock.day(3)
    svc.add_interaction(db, messaged, officer, "received", "Sure, send CVs")
    assert (messaged.next_reminder_on, messaged.auto_close_on) == (None, None)
    clock.day(30)
    assert svc.auto_close_due(db) == 0 and messaged.status == "Messaged"


def test_old_reply_does_not_stop_reminders(db, officer, clock, messaged):
    svc.add_interaction(db, messaged, officer, "received", "earlier chat",
                        occurred_at=datetime(2025, 12, 20, tzinfo=timezone.utc))
    assert messaged.next_reminder_on == d(5)


def test_logged_sent_message_does_not_reset_clock(db, officer, clock, messaged):
    clock.day(2)
    svc.add_interaction(db, messaged, officer, "sent", "Hi Priya...")
    assert messaged.next_reminder_on == d(5)  # only Messaged / Nudged move the clock


@pytest.mark.parametrize("status", ["New", "Request sent", "Connected", "Replied", "On hold"])
def test_no_automatic_reminders_outside_messaged(db, officer, clock, messaged, status):
    svc.change_status(db, messaged, status, officer)
    assert (messaged.next_reminder_on, messaged.auto_close_on) == (None, None)


def test_closed_and_moved_offline_get_no_reminders(db, officer, clock, messaged):
    svc.change_status(db, messaged, "Moved offline", officer, note="Shared HR email")
    assert messaged.next_reminder_on is None
    svc.change_status(db, messaged, "Closed", officer, outcome="Hired")
    assert messaged.next_reminder_on is None


# ---- manual "Follow up on" date ----

def test_manual_date_overrides_automatic_rule(db, officer, clock, messaged):
    svc.set_follow_up(db, messaged, d(20))  # "after Diwali"
    assert messaged.next_reminder_on == d(20)
    clock.day(5)
    assert due_ids(db) == []  # automatic day-5 reminder suppressed
    clock.day(20)
    assert due_ids(db) == [messaged.id]


def test_manual_date_blocks_autoclose(db, officer, clock, messaged):
    svc.nudge(db, messaged, officer)
    svc.nudge(db, messaged, officer)
    svc.set_follow_up(db, messaged, d(40))
    assert messaged.auto_close_on is None
    clock.day(15)
    assert svc.auto_close_due(db) == 0


def test_manual_date_can_be_earlier_than_automatic(db, officer, clock, messaged):
    svc.set_follow_up(db, messaged, d(2))
    clock.day(2)
    assert due_ids(db) == [messaged.id]


def test_passed_manual_date_cleared_when_officer_acts_then_rule_resumes(db, officer, clock, messaged):
    svc.set_follow_up(db, messaged, d(3))
    clock.day(3)
    svc.nudge(db, messaged, officer)  # acting on it
    assert messaged.follow_up_on is None
    assert messaged.next_reminder_on == d(13)  # automatic rule back: 10 days after nudge 1


def test_future_manual_date_survives_status_change(db, officer, clock, messaged):
    svc.set_follow_up(db, messaged, d(30))
    svc.change_status(db, messaged, "Replied", officer)
    assert messaged.follow_up_on == d(30) and messaged.next_reminder_on == d(30)


def test_clearing_manual_date_restores_rule(db, officer, clock, messaged):
    svc.set_follow_up(db, messaged, d(30))
    svc.set_follow_up(db, messaged, None)
    assert messaged.next_reminder_on == d(5)


def test_manual_date_works_on_any_status(db, officer, clock):
    c = svc.create_contact(db, officer, "Priya", "Infosys")
    svc.change_status(db, c, "Closed", officer, outcome="Not hiring")
    svc.set_follow_up(db, c, d(60))  # "try again next quarter"
    clock.day(60)
    assert due_ids(db) == [c.id]


# ---- stale requests ----

def test_stale_requests_hidden_from_default_list(db, officer, clock):
    old = svc.create_contact(db, officer, "Old", "Infosys")
    svc.change_status(db, old, "Request sent", officer)
    clock.day(1)
    fresh = svc.create_contact(db, officer, "Fresh", "Infosys")
    svc.change_status(db, fresh, "Request sent", officer)

    clock.day(21, hour_utc=4, minute=29)
    assert {c.id for c in svc.list_contacts(db)} == {old.id, fresh.id}  # exactly 21 days: not yet
    clock.day(22)
    assert [c.id for c in svc.list_contacts(db)] == [fresh.id]
    assert [c.id for c in svc.list_contacts(db, stale=True)] == [old.id]
    assert old.stale and not fresh.stale
    assert [c.id for c in svc.list_contacts(db, q="Old")] == [old.id]  # still searchable
    assert old.next_reminder_on is None  # no reminders


def test_stale_only_applies_to_request_sent(db, officer, clock):
    c = svc.create_contact(db, officer, "A", "Infosys")
    clock.day(40)
    assert [x.id for x in svc.list_contacts(db)] == [c.id]


# ---- On hold / reopen suggestions ----

@pytest.fixture
def infosys(db, officer, clock):
    talks = svc.create_contact(db, officer, "Priya", "Infosys")
    a = svc.create_contact(db, officer, "Ravi", "Infosys")
    b = svc.create_contact(db, officer, "Anu", "Infosys")
    done = svc.create_contact(db, officer, "Old", "Infosys")
    svc.change_status(db, a, "Messaged", officer)
    svc.change_status(db, done, "Closed", officer, outcome="Wrong person")
    svc.create_contact(db, officer, "Elsewhere", "TCS")
    return talks, a, b, done


def test_hold_suggested_on_moved_offline_then_reopen(db, officer, clock, infosys):
    talks, a, b, done = infosys
    svc.change_status(db, talks, "Moved offline", officer, note="Shared HR email")
    s = svc.suggestion_after(db, talks, "New")
    assert s["kind"] == "hold" and {c.id for c in s["contacts"]} == {a.id, b.id}  # open ones, same company
    assert a.status == "Messaged"  # nothing happens until the officer confirms

    assert svc.put_on_hold(db, [a.id, b.id], officer) == 2
    assert a.status == b.status == "On hold" and a.next_reminder_on is None

    svc.change_status(db, talks, "Closed", officer, outcome="Not hiring")
    s = svc.suggestion_after(db, talks, "Moved offline")
    assert s["kind"] == "reopen" and {c.id for c in s["contacts"]} == {a.id, b.id}

    clock.day(3)
    assert svc.reopen(db, [a.id, b.id], officer) == 2
    assert (a.status, b.status) == ("Messaged", "New")  # back to where they were
    assert a.next_reminder_on == d(8)  # fresh no-reply clock from reopening


def test_no_reopen_suggestion_for_good_outcome(db, officer, clock, infosys):
    talks, a, b, _ = infosys
    svc.change_status(db, talks, "Moved offline", officer, note="x")
    svc.put_on_hold(db, [a.id], officer)
    svc.change_status(db, talks, "Closed", officer, outcome="Hired")
    assert svc.suggestion_after(db, talks, "Moved offline") is None


def test_no_reopen_while_someone_else_in_talks(db, officer, clock, infosys):
    talks, a, b, _ = infosys
    svc.change_status(db, talks, "Moved offline", officer, note="x")
    svc.put_on_hold(db, [a.id], officer)
    svc.change_status(db, b, "Moved offline", officer, note="also talking")
    svc.change_status(db, talks, "Closed", officer, outcome="No response")
    assert svc.suggestion_after(db, talks, "Moved offline") is None


def test_no_suggestion_when_status_unchanged(db, officer, clock, infosys):
    talks, *_ = infosys
    svc.change_status(db, talks, "Moved offline", officer, note="x")
    assert svc.suggestion_after(db, talks, "Moved offline") is None


def test_put_on_hold_ignores_closed(db, officer, clock, infosys):
    _, _, _, done = infosys
    assert svc.put_on_hold(db, [done.id], officer) == 0 and done.status == "Closed"


def test_today_lists(db, officer, clock, messaged):
    new = svc.create_contact(db, officer, "Fresh", "TCS")
    clock.day(6)
    lists = svc.today_lists(db)
    assert [c.id for c in lists["due"]] == [messaged.id]
    assert [c.id for c in lists["new"]] == [new.id]


def test_api_today_nudge_follow_up_and_suggestions(db, officer, hod):
    from fastapi.testclient import TestClient
    from app.db import get_db
    from app.main import app
    app.dependency_overrides[get_db] = lambda: db
    client = TestClient(app)
    try:
        client.post("/api/auth/login", json={"username": "hod", "password": "password1"})
        assert client.get("/api/today").status_code == 403
        client.post("/api/auth/login", json={"username": "officer", "password": "password1"})
        a = client.post("/api/contacts", json={"name": "Priya", "company": "Infosys"}).json()["id"]
        b = client.post("/api/contacts", json={"name": "Ravi", "company": "Infosys"}).json()["id"]
        assert [c["id"] for c in client.get("/api/today").json()["new"]] == [a, b]

        r = client.post(f"/api/contacts/{a}/status", json={"status": "Messaged"}).json()
        assert r["suggestion"] is None and r["nudge_count"] == 0 and r["next_reminder_on"]
        assert client.post(f"/api/contacts/{a}/nudge").json()["nudge_count"] == 1
        r = client.post(f"/api/contacts/{a}/follow-up", json={"on": "2020-01-01"}).json()
        assert r["next_reminder_on"] == "2020-01-01"
        assert [c["id"] for c in client.get("/api/today").json()["due"]] == [a]

        r = client.post(f"/api/contacts/{a}/status", json={"status": "Moved offline", "note": "HR email"}).json()
        assert r["suggestion"]["kind"] == "hold" and [c["id"] for c in r["suggestion"]["contacts"]] == [b]
        assert client.post("/api/contacts/hold", json={"ids": [b]}).json() == {"changed": 1}
        r = client.post(f"/api/contacts/{a}/status", json={"status": "Closed", "outcome": "Not hiring"}).json()
        assert r["suggestion"]["kind"] == "reopen"
        assert client.post("/api/contacts/reopen", json={"ids": [b]}).json() == {"changed": 1}
        assert client.get(f"/api/contacts/{b}").json()["status"] == "New"
    finally:
        app.dependency_overrides.clear()


def test_your_move_list(db, officer, clock):
    connected = svc.create_contact(db, officer, "Connected one", "A")
    replied = svc.create_contact(db, officer, "Replied one", "B")
    offline = svc.create_contact(db, officer, "Offline one", "C")
    scheduled = svc.create_contact(db, officer, "Scheduled", "D")
    waiting = svc.create_contact(db, officer, "Messaged", "E")
    clock.day(1)
    svc.change_status(db, replied, "Replied", officer)
    clock.day(2)
    svc.change_status(db, offline, "Moved offline", officer, note="HR email")
    clock.day(3)
    svc.change_status(db, connected, "Connected", officer)
    svc.change_status(db, scheduled, "Replied", officer)
    svc.set_follow_up(db, scheduled, d(30))  # "after Diwali": not his move until then
    svc.change_status(db, waiting, "Messaged", officer)  # their move: covered by the no-reply rule

    lists = svc.today_lists(db)
    assert [c.name for c in lists["your_move"]] == ["Replied one", "Offline one", "Connected one"]  # longest wait first
    assert lists["new"] == []

    clock.day(30)
    lists = svc.today_lists(db)
    assert "Scheduled" in [c.name for c in lists["due"]] and "Scheduled" not in [c.name for c in lists["your_move"]]
