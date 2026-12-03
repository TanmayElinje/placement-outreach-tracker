import base64

from sqlalchemy import select
from sqlalchemy.orm import sessionmaker

from app.models import Upload
from app.services import inbox, uploads

PNG = b"\x89PNG\r\n\x1a\n"


def fake_drive(files):
    """Stands in for the Apps Script: hands out the files until each is marked done."""
    folder = {f"id{i}": (f"name{i}", data) for i, data in enumerate(files)}

    def call(done=None):
        if done:
            folder.pop(done)
            return {"ok": True}
        return {"files": [{"id": k, "name": n, "data": base64.b64encode(d).decode()} for k, (n, d) in folder.items()]}
    return folder, call


def test_pull_saves_new_screenshots_and_empties_folder(db, hod, monkeypatch, tmp_path):
    db.add(Upload(uploaded_by=hod.id, file_path="x.png", sha256=uploads.fingerprint(PNG + b"old")))
    db.commit()
    monkeypatch.setattr(inbox, "URL", "https://script.example")
    monkeypatch.setattr(inbox, "USER", "hod")
    monkeypatch.setattr(uploads, "UPLOAD_DIR", tmp_path)
    monkeypatch.setattr(inbox, "run_pending", lambda f: None)
    folder, call = fake_drive([PNG + b"a", PNG + b"old", b"not an image", PNG + b"b"])
    inbox.pull(sessionmaker(db.get_bind()), call)
    assert folder == {}  # repeats and non-images are dropped too, so they don't come back every 5 minutes
    new = db.scalars(select(Upload).where(Upload.source == "telegram")).all()
    assert len(new) == 2 and all(u.uploaded_by == hod.id for u in new)


def test_pull_off_without_url_and_survives_wrong_key(db, hod, monkeypatch):
    inbox.pull(sessionmaker(db.get_bind()), lambda **_: 1 / 0)  # URL empty: never calls
    monkeypatch.setattr(inbox, "URL", "https://script.example")
    monkeypatch.setattr(inbox, "USER", "hod")
    inbox.pull(sessionmaker(db.get_bind()), lambda **_: {"error": "wrong key"})
