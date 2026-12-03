"""Service tests on in-memory SQLite (no Postgres needed), plus one API walk New -> Closed."""
from urllib.parse import quote

import pytest
from fastapi.testclient import TestClient

from app.db import get_db
from app.main import app
from app.services import contacts as svc


@pytest.mark.parametrize("raw", [
    "https://www.linkedin.com/in/priya-sharma/",
    "https://www.linkedin.com/in/Priya-Sharma?utm_source=share&x=1",
    "http://linkedin.com/in/priya-sharma#about",
    "linkedin.com/in/priya-sharma",
    "  https://in.linkedin.com/in/priya-sharma/  ",
])
def test_normalise_profile_url(raw):
    assert svc.normalise_profile_url(raw) == "https://www.linkedin.com/in/priya-sharma"


@pytest.mark.parametrize("bad", ["https://example.com/in/x", "https://notlinkedin.com/in/x", "linkedin.com"])
def test_normalise_rejects_non_linkedin(bad):
    with pytest.raises(svc.ServiceError):
        svc.normalise_profile_url(bad)


LI = "https://www.linkedin.com/search/results/people/?keywords="


@pytest.mark.parametrize("name,company,keywords", [
    ("Priya Sharma", "Infosys", "Priya Sharma Infosys"),
    ("Priya Sharma", "Infosys & Co", "Priya Sharma Infosys"),
    ("Ritesh Dahite", "Peocit Software Solutions Pune", "Ritesh Dahite Peocit Software"),
    ("Saish Phondke", "Jaysynth Orgochem Limited", "Saish Phondke Jaysynth Orgochem"),
    ("Hrishikesh Sapkal", "Digiweave Mediatech LLP", "Hrishikesh Sapkal Digiweave Mediatech"),
    ("Shubham Kothawade", "MUFG Pension & Market Services", "Shubham Kothawade MUFG Pension"),
    ("Niranjan Sardeshpande", "Thane, Maharashtra, India", "Niranjan Sardeshpande"),  # a location, not a company
    ("Asha Rao (She/Her)", "Unknown", "Asha Rao"),
    ("Balaji. M, PHR", "TCS", "Balaji M TCS"),
])
def test_search_url(name, company, keywords):
    assert svc.linkedin_search_url(name, company) == LI + quote(keywords)


def test_backup_search_links():
    assert svc.linkedin_search_url("Priya Sharma") == LI + "Priya%20Sharma"
    assert svc.google_search_url("Priya Sharma", "Infosys Ltd") == \
        "https://www.google.com/search?q=" + quote('site:linkedin.com/in "Priya Sharma" Infosys')


def test_company_reused_by_normalised_name(db, officer):
    a = svc.create_contact(db, officer, "A", "Infosys")
    b = svc.create_contact(db, officer, "B", "  infosys. ")
    assert a.company_id == b.company_id


def test_duplicate_profile_url(db, officer):
    a = svc.create_contact(db, officer, "A", "X", profile_url="linkedin.com/in/a/")
    with pytest.raises(svc.DuplicateProfile) as e:
        svc.create_contact(db, officer, "B", "X", profile_url="https://www.linkedin.com/in/A?trk=1")
    assert e.value.existing_id == a.id
    b = svc.create_contact(db, officer, "B", "X")
    with pytest.raises(svc.DuplicateProfile):
        svc.update_contact(db, b, {"profile_url": "https://linkedin.com/in/a"})
    svc.update_contact(db, a, {"profile_url": "https://linkedin.com/in/a/"})  # own URL is fine


def test_status_any_to_any_with_history(db, officer):
    c = svc.create_contact(db, officer, "A", "X")
    svc.change_status(db, c, "Request sent", officer)
    svc.change_status(db, c, "Replied", officer)  # skipping steps is allowed
    assert [(h.from_status, h.to_status) for h in c.history] == \
        [(None, "New"), ("New", "Request sent"), ("Request sent", "Replied")]
    assert all(h.changed_by == officer.id for h in c.history)


def test_closed_needs_outcome_and_reopen_clears_it(db, officer):
    c = svc.create_contact(db, officer, "A", "X")
    with pytest.raises(svc.ServiceError):
        svc.change_status(db, c, "Closed", officer)
    with pytest.raises(svc.ServiceError):
        svc.change_status(db, c, "Closed", officer, outcome="Made up")
    svc.change_status(db, c, "Closed", officer, outcome="Not hiring")
    assert (c.status, c.closed_outcome) == ("Closed", "Not hiring")
    svc.change_status(db, c, "Messaged", officer)
    assert c.closed_outcome is None


def test_moved_offline_needs_note(db, officer):
    c = svc.create_contact(db, officer, "A", "X")
    with pytest.raises(svc.ServiceError):
        svc.change_status(db, c, "Moved offline", officer, note="  ")
    svc.change_status(db, c, "Moved offline", officer, note="Shared HR email")
    assert c.offline_note == "Shared HR email"


def test_unknown_status_rejected(db, officer):
    c = svc.create_contact(db, officer, "A", "X")
    with pytest.raises(svc.ServiceError):
        svc.change_status(db, c, "Ghosted", officer)


def test_api_new_to_closed_and_roles(db, officer, hod):
    app.dependency_overrides[get_db] = lambda: db
    client = TestClient(app)
    try:
        assert client.get("/api/contacts").status_code == 401
        assert client.post("/api/auth/login", json={"username": "hod", "password": "password1"}).status_code == 200
        assert client.get("/api/contacts").status_code == 200  # uploaders may look at contacts...
        assert client.post("/api/contacts", json={"name": "A", "company": "B"}).status_code == 403  # ...not add or change them
        assert client.get("/api/users").status_code == 403

        client.post("/api/auth/login", json={"username": "officer", "password": "password1"})
        c = client.post("/api/contacts", json={"name": "Priya Sharma", "company": "Infosys",
                                               "designation": "TA Lead"}).json()
        assert c["status"] == "New" and "keywords=Priya%20Sharma%20Infosys" in c["search_url"]
        cid = c["id"]
        r = client.patch(f"/api/contacts/{cid}", json={"profile_url": "linkedin.com/in/priya/"})
        assert r.json()["profile_url"] == "https://www.linkedin.com/in/priya"
        for s in ["Request sent", "Connected", "Messaged"]:
            assert client.post(f"/api/contacts/{cid}/status", json={"status": s}).status_code == 200
        client.post(f"/api/contacts/{cid}/interactions", json={"direction": "received", "text": "Send CVs"})
        assert client.post(f"/api/contacts/{cid}/status", json={"status": "Closed"}).status_code == 400
        r = client.post(f"/api/contacts/{cid}/status", json={"status": "Closed", "outcome": "Drive happened"})
        detail = r.json()
        assert detail["status"] == "Closed" and detail["closed_outcome"] == "Drive happened"
        assert len(detail["history"]) == 5 and detail["interactions"][0]["logged_by_name"] == "Officer"

        dup = client.post("/api/contacts", json={"name": "P", "company": "I", "profile_url": "linkedin.com/in/priya"})
        assert dup.status_code == 409 and dup.json()["existing_id"] == cid
    finally:
        app.dependency_overrides.clear()


def test_correcting_company_removes_the_misread_one(db, officer):
    from app.models import Company
    c = svc.create_contact(db, officer, "Asha Rao", "Thane, Maharashtra, India")
    svc.update_contact(db, c, {"company": "Infosys"})
    assert [co.name for co in db.query(Company).all()] == ["Infosys"]


def test_delete_contact(db, officer, hod):
    from app.models import Company, Contact, Upload
    from app.services import uploads
    upload = Upload(uploaded_by=hod.id, file_path="x.png", sha256="x")
    db.add(upload)
    db.commit()
    keep = svc.create_contact(db, officer, "Karishma Mahajan", "ScatterPie Analytics")
    extra = uploads.add_person(db, upload, "Karishma Mahajan", "Analyst", "")  # the reader missed the company
    db.commit()
    assert extra.duplicate_of_id == keep.id
    svc.add_interaction(db, extra, officer, "sent", "hello")
    svc.change_status(db, extra, "Messaged", officer)
    keep.duplicate_of_id = extra.id  # something pointing at the one we delete
    db.commit()

    app.dependency_overrides[get_db] = lambda: db
    client = TestClient(app)
    try:
        client.post("/api/auth/login", json={"username": "hod", "password": "password1"})
        assert client.delete(f"/api/contacts/{extra.id}").status_code == 403  # the HoD only looks
        client.post("/api/auth/login", json={"username": "officer", "password": "password1"})
        assert client.delete(f"/api/contacts/{extra.id}").status_code == 200
        assert client.delete(f"/api/contacts/{extra.id}").status_code == 404
    finally:
        app.dependency_overrides.clear()
    db.expire_all()
    assert [c.id for c in db.query(Contact)] == [keep.id] and keep.duplicate_of_id is None
    assert [c.name for c in db.query(Company)] == ["ScatterPie Analytics"]  # empty "Unknown" company went too
    assert db.get(Upload, upload.id)  # the screenshot stays
