"""The relay from outside the office (app/relay.py): requests replayed against the API, and nothing kept between them."""
from http.cookiejar import CookieJar, DefaultCookiePolicy

from fastapi.testclient import TestClient

from app import relay
from app.db import get_db
from app.main import app


def test_relay_passes_logins_and_keeps_none(db, officer):
    app.dependency_overrides[get_db] = lambda: db
    try:
        api = TestClient(app)
        api.cookies = CookieJar(policy=DefaultCookiePolicy(allowed_domains=[]))  # as relay.api_client makes it
        login = {"method": "POST", "path": "/api/auth/login", "headers": {"content-type": "application/json"}}
        details, content = relay.forward(login, b'{"username": "officer", "password": "password1"}', api)
        assert details["status"] == 200 and len(details["set_cookie"]) >= 2
        cookie = "; ".join(c.split(";")[0] for c in details["set_cookie"] if '=""' not in c)
        # Somebody else's request, with no cookie of its own, must not ride on that login.
        assert relay.forward({"method": "GET", "path": "/api/auth/me"}, None, api)[0]["status"] == 401
        assert relay.forward({"method": "GET", "path": "/api/auth/me", "headers": {"cookie": cookie, "host": "evil"}}, None, api)[0]["status"] == 200
        assert relay.forward({"method": "GET", "path": "/etc/passwd"}, None, api)[0]["status"] == 404
        assert relay.forward({"method": "GET", "path": "/api/../x"}, None, api)[0]["status"] == 404
    finally:
        app.dependency_overrides.clear()


def test_pack_round_trip():
    data = {"status": 200, "body": "Priya · Infosys ₹"}
    assert relay.unpack(relay.pack(data)) == data
