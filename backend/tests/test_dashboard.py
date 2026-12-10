"""Dashboard counts: activity by month (IST) from status history, status breakdown at the end of the month."""
from datetime import datetime, timezone

import pytest

from app import models
from app.services import contacts as svc
from app.services.dashboard import dashboard


def at(monkeypatch, *args):
    t = datetime(*args, tzinfo=timezone.utc)
    monkeypatch.setattr(svc, "now", lambda: t)
    monkeypatch.setattr(models, "now", lambda: t)


def test_dashboard(db, officer, monkeypatch):
    at(monkeypatch, 2026, 10, 10, 5)
    a = svc.create_contact(db, officer, "A", "X")
    b = svc.create_contact(db, officer, "B", "X")
    c = svc.create_contact(db, officer, "C", "Y")
    svc.change_status(db, a, "Request sent", officer)
    svc.change_status(db, a, "Messaged", officer)  # same person contacted twice: counts once
    svc.change_status(db, b, "Messaged", officer)
    svc.change_status(db, b, "Replied", officer)

    at(monkeypatch, 2026, 10, 31, 20)  # 01:30 IST on 1 Nov -> November
    svc.change_status(db, b, "Moved offline", officer, note="HR email")
    svc.change_status(db, c, "Request sent", officer)
    at(monkeypatch, 2026, 11, 5, 5)
    svc.change_status(db, a, "Closed", officer, outcome="No response")

    oct_ = dashboard(db, "2026-10")
    assert (oct_["contacted"], oct_["replied"], oct_["moved_offline"]) == (2, 1, 0)
    assert sum(oct_["closed_by_outcome"].values()) == 0
    nov = dashboard(db, "2026-11")
    assert (nov["contacted"], nov["replied"], nov["moved_offline"]) == (1, 0, 1)
    assert nov["closed_by_outcome"]["No response"] == 1
    everything = dashboard(db)
    assert (everything["contacted"], everything["replied"], everything["moved_offline"]) == (3, 1, 1)
    assert everything["by_status"] == {"New": 0, "Request sent": 1, "Connected": 0, "Messaged": 0, "Replied": 0,
                                       "Moved offline": 1, "On hold": 0, "Closed": 1}
    assert everything["pending_requests"] == 1 == nov["pending_requests"]
    # Status counts: where everyone stood when the month ended.
    assert {k: v for k, v in oct_["by_status"].items() if v} == {"New": 1, "Messaged": 1, "Replied": 1}
    assert oct_["pending_requests"] == 0  # C's request went out on 1 Nov
    assert nov["by_status"] == everything["by_status"]
    assert sum(dashboard(db, "2026-09")["by_status"].values()) == 0  # nobody added yet


def test_bad_month(db):
    with pytest.raises(svc.ServiceError):
        dashboard(db, "Nov 2026")


def test_uploader_sees_dashboard_but_not_contacts(db, officer, hod):
    from fastapi.testclient import TestClient
    from app.db import get_db
    from app.main import app
    svc.create_contact(db, officer, "A", "X")
    app.dependency_overrides[get_db] = lambda: db
    client = TestClient(app)
    try:
        assert client.get("/api/dashboard").status_code == 401  # still needs a login
        client.post("/api/auth/login", json={"username": "hod", "password": "password1"})
        r = client.get("/api/dashboard")
        assert r.status_code == 200 and r.json()["by_status"]["New"] == 1
        assert client.get("/api/today").status_code == 403  # the officer's work list stays his
        assert client.get("/api/report?start=2026-12-01&end=2026-12-31").status_code == 403  # officer makes it
        staff = TestClient(app)
        staff.post("/api/auth/login", json={"username": officer.username, "password": "password1"})
        r = staff.get("/api/report?start=2000-01-01&end=2100-01-01")
        assert r.status_code == 200 and r.json()["new_contacts"][0]["name"] == "A"
    finally:
        app.dependency_overrides.clear()


def test_report_date_range(db, officer, monkeypatch):
    from datetime import date
    from app.services.dashboard import report
    at(monkeypatch, 2026, 12, 1, 5)
    a = svc.create_contact(db, officer, "A", "X")
    a.created_at = datetime(2026, 12, 1, 5, tzinfo=timezone.utc)  # column default ignores the patched clock
    svc.change_status(db, a, "Messaged", officer)
    at(monkeypatch, 2026, 12, 7, 20)  # 01:30 IST on 8 Dec
    svc.create_contact(db, officer, "B", "Y").created_at = datetime(2026, 12, 7, 20, tzinfo=timezone.utc)
    db.flush()
    first_week = report(db, date(2026, 12, 1), date(2026, 12, 7))
    assert [c.name for c in first_week["new_contacts"]] == ["A"]
    assert first_week["contacted"] == 1 and first_week["by_status"]["New"] == 0
    whole = report(db, date(2026, 12, 1), date(2026, 12, 8))  # To date counts in full
    assert [c.name for c in whole["new_contacts"]] == ["A", "B"]
    assert report(db, date(2026, 12, 8), date(2026, 12, 8))["contacted"] == 0
    with pytest.raises(svc.ServiceError):
        report(db, date(2026, 12, 8), date(2026, 12, 1))

    at(monkeypatch, 2026, 12, 9, 5)
    c = svc.create_contact(db, officer, "C", "Z")
    d = svc.create_contact(db, officer, "D", "Z")
    svc.change_status(db, a, "Replied", officer)
    svc.change_status(db, a, "Closed", officer, outcome="No response")
    svc.change_status(db, c, "Request sent", officer)
    svc.change_status(db, c, "Moved offline", officer, note="HR email")
    svc.change_status(db, d, "Messaged", officer)
    svc.change_status(db, d, "Closed", officer, outcome="Hired")
    dec9 = report(db, date(2026, 12, 9), date(2026, 12, 9))
    assert [(x.name, x.closed_outcome) for x in dec9["results"]] == [("D", "Hired"), ("A", "No response")]
    assert {x.name for x in dec9["warm_leads"]} == {"A", "C"}
    assert dec9["companies_reached"] == ["Z"]  # A was contacted on 1 Dec, not in this period
    week = report(db, date(2026, 12, 1), date(2026, 12, 9))["timeline"]
    assert week["step"] == "day" and len(week["points"]) == 9
    assert [p["contacted"] for p in week["points"]] == [1, 0, 0, 0, 0, 0, 0, 0, 2]  # 9 Dec: C and D
    assert week["points"][7]["added"] == 1  # B, added 01:30 IST on 8 Dec
    months = report(db, date(2026, 1, 15), date(2026, 12, 31))["timeline"]
    assert months["step"] == "month" and months["points"][0]["start"] == "2026-01-01" and len(months["points"]) == 12
    assert report(db, date(2026, 11, 1), date(2026, 12, 31))["timeline"]["points"][0]["start"] == "2026-10-26"  # Monday
    from app.services.dashboard import dashboard_timeline
    nov = dashboard_timeline(db, "2026-11")
    assert nov["step"] == "day" and len(nov["points"]) == 30 and nov["points"][-1]["start"] == "2026-11-30"
    assert dashboard_timeline(db)["points"][-1]["added"] >= 1  # all time runs up to today

    # Each bar's list holds exactly the people it counts.
    from app.services.dashboard import section

    def names(kind, key, first=None, last=None):
        return sorted(c.name for c in svc.list_contacts(db, ids=section(kind, key, first, last)))
    d9 = (date(2026, 12, 9), date(2026, 12, 9))
    assert names("reached", "Contacted", *d9) == ["C", "D"] and dec9["contacted"] == 2
    assert names("reached", "Replied", *d9) == ["A"] and names("reached", "Moved offline", *d9) == ["C"]
    assert names("outcome", "Drive or hired", *d9) == ["D"] and names("outcome", "No response") == ["A"]
    assert names("status", "Closed") == ["A", "D"]
    assert names("status", "Messaged", date(2026, 12, 1), date(2026, 12, 7)) == ["A"]  # as it stood on 7 Dec
    assert names("added", "", date(2026, 12, 8), date(2026, 12, 8)) == ["B"]
    with pytest.raises(svc.ServiceError):
        section("reached", "Replied", date(2026, 12, 9), None)
    assert report(db, date(2026, 12, 1), date(2026, 12, 9))["companies_reached"] == ["X", "Z"]
