"""Several accounts signed in in one browser (officer in one tab, HoD in another)."""
from fastapi.testclient import TestClient

from app.db import get_db
from app.main import app


def test_two_accounts_in_one_browser(db, officer, hod):
    app.dependency_overrides[get_db] = lambda: db
    client = TestClient(app)  # one cookie jar = one browser
    login = lambda u: client.post("/api/auth/login", json={"username": u, "password": "password1"})
    as_ = lambda user: {"X-Session-User": str(user.id)}  # what each tab sends
    try:
        assert login("officer").status_code == 200
        assert login("hod").status_code == 200  # doesn't sign the officer out

        # Each tab uses its own account.
        assert client.get("/api/auth/me", headers=as_(officer)).json()["username"] == "officer"
        assert client.get("/api/auth/me", headers=as_(hod)).json()["username"] == "hod"
        assert client.get("/api/today", headers=as_(officer)).status_code == 200
        assert client.get("/api/today", headers=as_(hod)).status_code == 403  # HoD still can't see officer pages
        # A new tab (no header) opens as whoever logged in last.
        assert client.get("/api/auth/me").json()["username"] == "hod"

        # Logging out in the HoD's tab leaves the officer signed in.
        client.post("/api/auth/logout", headers=as_(hod))
        assert client.get("/api/auth/me", headers=as_(hod)).status_code == 401
        assert client.get("/api/auth/me", headers=as_(officer)).json()["username"] == "officer"
    finally:
        app.dependency_overrides.clear()


def test_tab_cannot_claim_an_account_it_has_no_login_for(db, officer, hod):
    app.dependency_overrides[get_db] = lambda: db
    client = TestClient(app)
    try:
        client.post("/api/auth/login", json={"username": "hod", "password": "password1"})
        assert client.get("/api/today", headers={"X-Session-User": str(officer.id)}).status_code == 401
        # A cookie named for the officer but holding the HoD's token doesn't count either.
        token = client.cookies.get(f"session_{hod.id}")
        client.cookies.set(f"session_{officer.id}", token)
        assert client.get("/api/today", headers={"X-Session-User": str(officer.id)}).status_code == 401
    finally:
        app.dependency_overrides.clear()
