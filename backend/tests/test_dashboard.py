"""Dashboard counts: activity by month (IST) from status history, status breakdown right now."""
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
    assert everything["pending_requests"] == 1 == nov["pending_requests"]  # always "right now"


def test_bad_month(db):
    with pytest.raises(svc.ServiceError):
        dashboard(db, "Nov 2026")
