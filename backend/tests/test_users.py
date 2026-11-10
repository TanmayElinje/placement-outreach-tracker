"""Admin owns accounts; repeated wrong passwords lock a username."""
import pytest
from fastapi.testclient import TestClient

from app.api import auth
from app.db import get_db
from app.main import app
from app.services.contacts import ServiceError, add_interaction, create_contact
from app.services.users import create_user, delete_user, update_user


def test_admin_cannot_lock_themself_out(db):
    admin = create_user(db, "Owner", "owner", "password1", "admin")
    with pytest.raises(ServiceError):
        update_user(db, admin, {"is_active": False}, admin)
    with pytest.raises(ServiceError):
        update_user(db, admin, {"role": "officer"}, admin)
    with pytest.raises(ServiceError):
        delete_user(db, admin, admin)
    update_user(db, admin, {"name": "Owner 2", "role": "admin"}, admin)  # harmless edits are fine


def test_delete_only_unused_accounts(db, officer, hod):
    admin = create_user(db, "Owner", "owner", "password1", "admin")
    contact = create_contact(db, officer, "Asha Rao", "Acme", "HR")
    add_interaction(db, contact, officer, "sent", "Hi")
    with pytest.raises(ServiceError):
        delete_user(db, officer, admin)  # has activity
    delete_user(db, hod, admin)  # never used
    assert db.get(type(hod), hod.id) is None


def test_login_locks_after_repeated_wrong_passwords(db, officer):
    app.dependency_overrides[get_db] = lambda: db
    auth._fails.clear()
    client = TestClient(app)
    login = lambda pw: client.post("/api/auth/login", json={"username": "officer", "password": pw}).status_code
    try:
        for _ in range(auth.MAX_FAILS):
            assert login("wrong") == 401
        assert login("password1") == 429  # locked even with the right password
        auth._fails["officer"] = (auth.MAX_FAILS, auth.now() - auth.LOCK_FOR)  # lock runs out
        assert login("password1") == 200
        assert "officer" not in auth._fails
    finally:
        app.dependency_overrides.clear()
        auth._fails.clear()
