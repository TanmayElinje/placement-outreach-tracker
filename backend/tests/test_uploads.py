"""Uploads and extraction with a fake LLM: success, LLM down, bad answers, company suggestion, duplicates."""
import json

import httpx
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select
from sqlalchemy.orm import sessionmaker

from app.db import get_db
from app.main import app
from app.models import Company, Contact
from app.services import contacts as csvc
from app.services import extraction
from app.services import uploads as svc
from app.services.extraction import Person

PNG = b"\x89PNG\r\n\x1a\n" + b"0" * 20


@pytest.fixture(autouse=True)
def tmp_uploads(tmp_path, monkeypatch):
    monkeypatch.setattr(svc, "UPLOAD_DIR", tmp_path)


def fake_llm(monkeypatch, *answers):
    """Each call to extract() returns/raises the next answer."""
    calls = []

    def extract(image):
        answer = answers[len(calls)]
        calls.append(image)
        if isinstance(answer, Exception):
            raise answer
        return answer
    monkeypatch.setattr(extraction, "extract", extract)
    return calls


def count(db, model):
    return db.scalar(select(func.count()).select_from(model))


def test_image_ext():
    assert svc.image_ext(PNG) == "png"
    assert svc.image_ext(b"\xff\xd8\xff\xe0rest") == "jpg"
    assert svc.image_ext(b"RIFF\x00\x00\x00\x00WEBPVP8 ") == "webp"
    assert svc.image_ext(b"<svg>") is None


def test_parse():
    text = "Priya | 2nd\nTA Lead at Infosys\nRavi\nHR at Tata Consultancy\nServices"
    people, unclear = extraction.parse(
        '{"people":[{"name":" Priya ","designation":"TA Lead","company":"Infosys"},'
        '{"name":"","designation":"x","company":"y"}],"unclear":true}', text)
    assert people == [Person("Priya", "TA Lead", "Infosys")] and unclear
    made_up = '{"people":[{"name":"John Doe","designation":"Software Engineer","company":"TechCorp"}],"unclear":false}'
    looping = '{"people":[' + ",".join(['{"name":"Ravi","designation":"HR","company":"TCS"}'] * 2) + '],"unclear":false}'
    for bad in ["not json", '{"unclear":false}', '{"people":"x","unclear":false}', made_up, looping]:
        with pytest.raises(extraction.BadOutput):
            extraction.parse(bad, text)

    def company(name):
        return extraction.parse('{"people":[{"name":"Ravi","designation":"HR","company":"%s"}],"unclear":false}' % name, text)
    assert company("Tata Consultancy Services") == ([Person("Ravi", "HR", "Tata Consultancy Services")], False)
    assert company("Wipro") == ([Person("Ravi", "HR", "")], True)  # not on the screen: left out, officer asked


def piece(x, y, text, h=20):
    return [x, y, x + 100, y + h, text, 0.5]


def test_layout():
    # The Connect button sits level with the second line of a headline that wraps.
    assert extraction.layout([piece(300, 31, "Connect"), piece(150, 2, "2nd"), piece(0, 0, "Priya"), piece(0, 25, "HR at Tata"),
                              piece(0, 50, "Consultancy"), piece(0, 120, "Ravi")]) == \
        "Priya | 2nd\nHR at Tata\nConsultancy\n\nRavi"
    assert extraction.layout([]) == ""


def test_extract(monkeypatch):
    sent = []

    def answer(status, body):
        def post(url, **kw):
            sent.append((url, kw))
            return httpx.Response(status, json=body, request=httpx.Request("POST", url))
        monkeypatch.setattr(httpx, "post", post)
    monkeypatch.setattr(extraction, "READER_API_KEY", "k")
    monkeypatch.setattr(extraction, "ocr", lambda image: [piece(0, 0, "Priya"), piece(0, 25, "HR at TCS")])
    answer(200, {"choices": [{"message": {
        "content": '{"people":[{"name":"Priya","designation":"HR","company":"TCS"}],"unclear":false}'}}]})
    assert extraction.extract(PNG) == ([Person("Priya", "HR", "TCS")], True)  # hard to read: officer asked to check
    url, kw = sent[0]
    assert url.endswith("/v1/chat/completions") and kw["headers"] == {"Authorization": "Bearer k"}
    for status, body in [(401, {}), (500, {}), (200, {}), (200, [])]:  # the server's trouble: the upload waits
        answer(status, body)
        with pytest.raises(extraction.LLMUnavailable):
            extraction.extract(PNG)

    def down(*a, **kw):
        raise httpx.ConnectError("refused")
    monkeypatch.setattr(httpx, "post", down)
    with pytest.raises(extraction.LLMUnavailable):
        extraction.extract(PNG)
    monkeypatch.setattr(extraction, "ocr", lambda image: [])
    assert extraction.extract(PNG) == ([], True)  # nothing written on it: not worth asking


def test_company_line_when_the_model_misses_it(monkeypatch):
    def read(*lines, company=""):
        monkeypatch.setattr(extraction, "ocr", lambda image: [[0, i * 25, 100, i * 25 + 20, t, 0.99] for i, t in enumerate(lines)])
        monkeypatch.setattr(extraction, "ask", lambda text: json.dumps(
            {"people": [{"name": "Karishma Mahajan", "designation": "", "company": company}], "unclear": False}))
        [person], _ = extraction.extract(PNG)
        return person.company
    top = "Karishma MahajanShe/Her · 2nd", "Business Analyst|SQL"
    school = "Vidyapeeths Institute of Management Studies"
    assert read(*top, "ScatterPie Analytics + 1 more · Bharati", school) == "ScatterPie Analytics"
    assert read(*top, "WTW + 1 more", "Thane, Maharashtra, India") == "WTW"
    assert read(*top, "Acme · Pune University") == "Acme"
    assert read(*top, "Pune University", "Mumbai · Contact info", "12,175 followers · 500+ connections") == ""
    assert read(*top, "Acme + 1 more", company="SQL") == "SQL"  # what the model found stays


def test_pronouns_and_mutual_connections_are_left_out(monkeypatch):
    asked = []
    lines = ["Karishma MahajanShe/Her · 2nd", "Shell/Hero (He/Him)", "Davinder, Vaishnav and 41 other mutual", "connections",
             "Dr Kiran, Vandana and 40", "other mutual connections", "Ravi is a mutual connection", "HR at HDFC Mutual Fund"]
    monkeypatch.setattr(extraction, "ocr", lambda image: [piece(0, i * 25, t) for i, t in enumerate(lines)])
    monkeypatch.setattr(extraction, "ask", lambda text: asked.append(text) or '{"people":[],"unclear":false}')
    extraction.extract(PNG)
    assert [line.strip() for line in asked[0].splitlines() if line.strip()] == \
        ["Karishma Mahajan  · 2nd", "Shell/Hero", "HR at HDFC Mutual Fund"]


def test_fill_unknown_companies(db, hod, monkeypatch):
    fake_llm(monkeypatch, ([Person("Karishma Mahajan", "Analyst", ""), Person("Ravi", "HR", "")], False),
             ([Person("karishma mahajan", "Boss", "ScatterPie Analytics"), Person("Ravi", "HR", "")], False),
             extraction.BadOutput("x"))
    upload = svc.save_upload(db, hod, PNG)
    svc.process(db, upload)
    svc.fill_unknown_companies(db)
    assert [(c.name, c.designation, c.company.name) for c in upload.contacts] == \
        [("Karishma Mahajan", "Analyst", "ScatterPie Analytics"), ("Ravi", "HR", "Unknown")]


def test_ocr_runs_apart(monkeypatch, tmp_path):
    program = tmp_path / "fake_ocr.py"
    monkeypatch.setattr(extraction, "OCR_PROGRAM", str(program))
    program.write_text("import sys; print('loading...'); print('[[0, 0, 9, 9, \"Zoë\", %d]]' % len(open(sys.argv[1], 'rb').read()))",
                       encoding="utf-8")
    assert extraction.ocr(PNG) == [[0, 0, 9, 9, "Zoë", len(PNG)]]
    program.write_text("import sys; sys.exit(3)")  # not installed: the upload waits
    with pytest.raises(extraction.LLMUnavailable):
        extraction.ocr(PNG)
    program.write_text("1/0")  # this screenshot's fault: tried again, then left for the officer
    with pytest.raises(extraction.BadOutput):
        extraction.ocr(PNG)


def test_success_creates_new_contacts(db, hod, monkeypatch):
    fake_llm(monkeypatch, ([Person("Priya", "TA Lead", "Infosys"), Person("Ravi", "HR", "TCS")], True))
    upload = svc.save_upload(db, hod, PNG)
    assert svc.process(db, upload)
    assert (upload.extraction_status, upload.unclear) == ("done", True)
    assert [(c.name, c.company.name, c.status) for c in upload.contacts] == \
        [("Priya", "Infosys", "New"), ("Ravi", "TCS", "New")]
    assert upload.contacts[0].history[0].changed_by == hod.id
    assert upload.contacts[0].uploaded_by == ["HoD"]


def test_llm_down_keeps_pending_and_stops_queue(db, hod, monkeypatch):
    calls = fake_llm(monkeypatch, extraction.LLMUnavailable("refused"))
    a, b = svc.save_upload(db, hod, PNG), svc.save_upload(db, hod, PNG)
    svc.run_pending(sessionmaker(db.get_bind()))
    db.expire_all()
    assert len(calls) == 1  # didn't hammer the LLM for the second one
    assert a.extraction_status == b.extraction_status == "pending"
    assert "offline" in a.error and a.attempts == 0

    fake_llm(monkeypatch, ([Person("Priya", "", "Infosys")], False), ([], False))
    svc.run_pending(sessionmaker(db.get_bind()))  # LLM back: both get read
    db.expire_all()
    assert (a.extraction_status, b.extraction_status) == ("done", "failed")
    assert b.error == "No people found in this screenshot"


def test_bad_answers_fail_after_three(db, hod, monkeypatch):
    fake_llm(monkeypatch, *[extraction.BadOutput("garbage")] * 3)
    upload = svc.save_upload(db, hod, PNG)
    for expected in ["pending", "pending", "failed"]:
        svc.process(db, upload)
        assert upload.extraction_status == expected
    assert count(db, Contact) == 0


def test_close_company_name_is_suggested(db, officer, hod, monkeypatch):
    infosys = csvc.create_contact(db, officer, "Someone", "Infosys").company
    fake_llm(monkeypatch, ([Person("Priya", "", "Infosys Ltd"), Person("Ravi", "", "infosys")], False))
    upload = svc.save_upload(db, hod, PNG)
    svc.process(db, upload)
    priya, ravi = upload.contacts
    assert ravi.company_id == infosys.id and ravi.suggested_company_id is None  # exact match: no question
    assert priya.company.name == "Infosys Ltd" and priya.suggested_company_id == infosys.id

    csvc.resolve_company_suggestion(db, priya, True)
    assert priya.company_id == infosys.id and priya.suggested_company_id is None
    assert db.scalar(select(Company).where(Company.name == "Infosys Ltd")) is None  # empty company removed


def test_company_suggestion_rejected_keeps_company(db, officer, hod, monkeypatch):
    csvc.create_contact(db, officer, "Someone", "Infosys")
    fake_llm(monkeypatch, ([Person("Priya", "", "Infosys Ltd")], False))
    upload = svc.save_upload(db, hod, PNG)
    svc.process(db, upload)
    priya = upload.contacts[0]
    csvc.resolve_company_suggestion(db, priya, False)
    assert priya.company.name == "Infosys Ltd" and priya.suggested_company_id is None


def test_unrelated_company_not_suggested(db, officer):
    csvc.create_contact(db, officer, "A", "Infosys")
    assert csvc.similar_company(db, "Infosys BPM") is None
    assert csvc.similar_company(db, "Wipro") is None
    assert csvc.similar_company(db, "Infosys Private Limited").name == "Infosys"


def test_duplicate_flag_and_merge(db, officer, hod, monkeypatch):
    first = csvc.create_contact(db, officer, "Priya Sharma", "Infosys")
    csvc.change_status(db, first, "Messaged", officer)
    fake_llm(monkeypatch, ([Person("priya sharma", "TA Lead", "Infosys")], False))
    upload = svc.save_upload(db, hod, PNG)
    svc.process(db, upload)
    dup = upload.contacts[0]
    assert dup.duplicate_of_id == first.id
    csvc.add_interaction(db, dup, officer, "sent", "hello")

    kept = csvc.resolve_duplicate(db, dup, True)
    assert kept.id == first.id and kept.status == "Messaged"
    assert count(db, Contact) == 1
    assert [u.id for u in kept.uploads] == [upload.id] and kept.uploaded_by == ["HoD"]
    assert [i.text for i in kept.interactions] == ["hello"]


def test_duplicate_when_reader_missed_the_company(db, officer, hod, monkeypatch):
    first = csvc.create_contact(db, officer, "Karishma Mahajan", "ScatterPie Analytics")
    other = csvc.create_contact(db, officer, "Karishma Mahajan", "Infosys")  # same name, another company
    fake_llm(monkeypatch, ([Person("Karishma Mahajan", "Analyst", "")], False),
             ([Person("Karishma Mahajan", "Analyst", "Wipro")], False))
    upload = svc.save_upload(db, hod, PNG)
    svc.process(db, upload)
    dup = upload.contacts[0]
    assert dup.company.name == "Unknown" and dup.duplicate_of_id == first.id  # oldest same name
    upload2 = svc.save_upload(db, hod, PNG + b"2")
    svc.process(db, upload2)
    assert upload2.contacts[0].duplicate_of_id == dup.id  # a known company matches an earlier Unknown one
    assert other.id


def test_merge_records_also_uploaded_by(db, officer, hod, monkeypatch):
    fake_llm(monkeypatch, ([Person("Priya", "", "Infosys")], False), ([Person("Priya", "", "Infosys")], False))
    u1 = svc.save_upload(db, hod, PNG)
    svc.process(db, u1)
    u2 = svc.save_upload(db, officer, PNG)
    svc.process(db, u2)
    kept = csvc.resolve_duplicate(db, u2.contacts[0], True)
    assert kept.uploaded_by == ["HoD", "Officer"]


def test_not_a_duplicate_clears_flag(db, officer, hod, monkeypatch):
    csvc.create_contact(db, officer, "Priya", "Infosys")
    fake_llm(monkeypatch, ([Person("Priya", "", "Infosys")], False))
    upload = svc.save_upload(db, hod, PNG)
    svc.process(db, upload)
    c = csvc.resolve_duplicate(db, upload.contacts[0], False)
    assert c.duplicate_of_id is None and count(db, Contact) == 2


def test_api_upload_roles_and_manual_entry(db, officer, hod, monkeypatch):
    fake_llm(monkeypatch, extraction.LLMUnavailable("down"))
    monkeypatch.setattr(svc, "run_pending", lambda: None)  # LLM is "down": nothing gets read
    app.dependency_overrides[get_db] = lambda: db
    client = TestClient(app)
    login = lambda u: client.post("/api/auth/login", json={"username": u, "password": "password1"})
    try:
        login("hod")
        r = client.post("/api/uploads", files=[("files", ("a.png", PNG, "image/png")), ("files", ("b.png", PNG + b"1", "image/png"))])
        assert r.status_code == 200 and [u["extraction_status"] for u in r.json()] == ["pending", "pending"]
        uid = r.json()[0]["id"]
        bad = client.post("/api/uploads", files=[("files", ("x.png", b"<script>", "image/png"))])
        assert bad.status_code == 400
        # The same file again is refused, with nothing saved (not even the new file sent alongside it).
        again = client.post("/api/uploads", files=[("files", ("new.png", PNG + b"2", "image/png")),
                                                   ("files", ("copy.png", PNG, "image/png"))])
        assert again.status_code == 400 and "copy.png was already uploaded" in again.json()["detail"]
        assert again.json()["repeats"] == [1]  # which ones to remove; new.png (position 0) is fine
        twice = client.post("/api/uploads", files=[("files", ("c.png", PNG + b"3", "image/png")),
                                                   ("files", ("d.png", PNG + b"3", "image/png"))])
        assert twice.status_code == 400 and "twice" in twice.json()["detail"]
        assert twice.json()["repeats"] == [1]  # the first copy stays
        assert client.get(f"/api/uploads/{uid}/file").content == PNG
        assert client.post(f"/api/uploads/{uid}/contacts", json={"name": "X", "company": "Y"}).status_code == 403

        login("officer")
        own = svc.save_upload(db, officer, PNG)
        r = client.post(f"/api/uploads/{uid}/contacts", json={"name": "Priya", "company": "Infosys", "designation": "HR"})
        assert r.status_code == 200 and r.json()["uploaded_by"] == ["HoD"]

        client.post("/api/auth/logout")  # officer signs out; only the HoD is signed in on this browser now
        login("hod")
        mine = client.get("/api/uploads").json()
        assert {u["id"] for u in mine} == {uid, uid + 1}  # not the officer's upload
        first = next(u for u in mine if u["id"] == uid)
        assert first["extraction_status"] == "done" and first["contacts"][0]["name"] == "Priya"
        assert client.get(f"/api/uploads/{own.id}/file").status_code == 200  # screenshots: everyone may look
        # The HoD can look at contacts and companies, but not change them.
        assert client.get("/api/contacts").status_code == 200
        assert client.get(f"/api/contacts/{r.json()['id']}").status_code == 200
        assert client.get("/api/companies").status_code == 200
        assert client.post(f"/api/contacts/{r.json()['id']}/status", json={"status": "Request sent"}).status_code == 403
        assert client.patch(f"/api/contacts/{r.json()['id']}", json={"name": "Z"}).status_code == 403
        client.post("/api/auth/logout")
        assert client.get(f"/api/uploads/{own.id}/file").status_code == 404  # nobody signed in
    finally:
        app.dependency_overrides.clear()


def test_school_after_dot_is_not_part_of_company(db, hod):
    upload = svc.save_upload(db, hod, PNG)
    c = svc.add_person(db, upload, "Pankaj K", "Engineer", "First Advantage · Centre for Development of Advanced Computing (C-DAC)")
    assert c.company.name == "First Advantage"
    c = svc.add_person(db, upload, "Karan M", "Analyst", "Acme Analytics + 1 more · Some Institute")
    assert c.company.name == "Acme Analytics"


def test_screenshot_can_be_sent_again_after_its_people_are_deleted(db, officer, hod, monkeypatch):
    fake_llm(monkeypatch, ([Person("Karishma Mahajan", "Analyst", "ScatterPie Analytics")], False))
    upload = svc.save_upload(db, hod, PNG)
    with pytest.raises(svc.RepeatedUploads):  # still being read: a repeat
        svc.check_not_repeated(db, [("again.png", PNG)])
    svc.process(db, upload)
    with pytest.raises(svc.RepeatedUploads):  # has a person: a repeat
        svc.check_not_repeated(db, [("again.png", PNG)])
    csvc.delete_contact(db, upload.contacts[0])
    svc.check_not_repeated(db, [("again.png", PNG)])  # nobody left from it: fine to send again


def test_uploads_list_hides_deleted_and_merged(db, officer, hod, monkeypatch):
    fake_llm(monkeypatch, ([Person("A One", "x", "Acme")], False), ([Person("A One", "x", "Acme")], False),
             ([Person("B Two", "x", "Acme")], False))
    first, dup, gone = (svc.save_upload(db, hod, PNG + bytes([i])) for i in range(3))
    for u in (first, dup, gone):
        svc.process(db, u)
    unread = svc.save_upload(db, hod, PNG + b"9")
    assert all(svc.listed(u) for u in (first, dup, gone, unread))
    csvc.resolve_duplicate(db, dup.contacts[0], True)  # same person as in `first`
    csvc.delete_contact(db, gone.contacts[0])
    db.expire_all()
    assert [svc.listed(u) for u in (first, dup, gone, unread)] == [True, False, False, True]
