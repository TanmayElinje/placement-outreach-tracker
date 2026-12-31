"""Screenshots: save, read with the LLM (with retries), turn people into New contacts."""
import hashlib
import logging
import os
import re
import threading
from pathlib import Path
from uuid import uuid4

from sqlalchemy import exists, or_, select
from sqlalchemy.orm import Session

from ..db import SessionLocal
from ..models import Company, Contact, ContactUpload, Upload, User
from . import extraction, notifications
from .contacts import (UNKNOWN, ServiceError, add_contact, find_company, find_same_person, ist_date, similar_company,
                       update_contact)

log = logging.getLogger(__name__)

UPLOAD_DIR = Path(os.environ.get("UPLOAD_DIR", "screenshots"))
MAX_BYTES = 10 * 1024 * 1024
MAX_BAD_ANSWERS = 3  # then give up and leave it to the officer

# Magic bytes -> extension. We decide the type ourselves; the browser's claim isn't trusted.
_SIGNATURES = {b"\x89PNG\r\n\x1a\n": "png", b"\xff\xd8\xff": "jpg"}


def image_ext(data: bytes) -> str | None:
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "webp"
    return next((ext for sig, ext in _SIGNATURES.items() if data.startswith(sig)), None)


def fingerprint(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


class RepeatedUploads(ServiceError):
    """Some files in the batch were sent before; `repeats` are their positions (0-based) in the batch."""
    def __init__(self, message: str, repeats: list[int]):
        super().__init__(message)
        self.repeats = repeats


def check_not_repeated(db: Session, files: list[tuple[str, bytes]]):
    """Refuse the whole batch if any file is exactly one sent before (or appears twice in this batch), naming
    every such file so the page can mark them and offer to remove just those.
    Only byte-identical files: a fresh screenshot of the same profile is caught later by the same-person check.
    An earlier copy whose people were all deleted doesn't count, so it can be sent again."""
    seen, repeats, reasons = set(), [], []
    for i, (name, data) in enumerate(files):
        digest = fingerprint(data)
        earlier = db.scalar(select(Upload).where(
            Upload.sha256 == digest,
            or_(Upload.extraction_status == "pending", exists().where(ContactUpload.upload_id == Upload.id)))
            .order_by(Upload.id))
        if earlier:
            day = ist_date(earlier.created_at).strftime("%d %b %Y").lstrip("0")
            reasons.append(f"{name} was already uploaded on {day} by {earlier.uploader.name}")
        elif digest in seen:
            reasons.append(f"{name} is in this batch twice")
        else:
            seen.add(digest)
            continue
        repeats.append(i)
    if repeats:
        # One line per file (the Upload page shows line breaks).
        lines = ["Nothing was uploaded; remove the repeats and send the rest."] + [f"• {r}" for r in reasons]
        raise RepeatedUploads("\n".join(lines), repeats)


def save_upload(db: Session, user: User, data: bytes) -> Upload:
    ext = image_ext(data)
    if not ext:
        raise ServiceError("Only PNG, JPEG or WebP screenshots can be uploaded")
    if len(data) > MAX_BYTES:
        raise ServiceError("Screenshot is too large (max 10 MB)")
    UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
    name = f"{uuid4().hex}.{ext}"
    (UPLOAD_DIR / name).write_bytes(data)
    upload = Upload(uploaded_by=user.id, file_path=name, sha256=fingerprint(data))
    db.add(upload)
    db.commit()
    return upload


def listed(upload: Upload) -> bool:
    """Shown on Screenshots unless nobody from it is left: everyone was deleted, or merged into a person who came
    from an earlier screenshot (a duplicate). Screenshots still being read or that couldn't be read stay."""
    if upload.extraction_status != "done":
        return True
    return any(c.uploads[0].id == upload.id for c in upload.contacts)


def file_path(upload: Upload) -> Path:
    return UPLOAD_DIR / upload.file_path


def add_person(db: Session, upload: Upload, name: str, designation: str, company: str) -> Contact:
    """One person from a screenshot -> New contact, flagged for a close company name or a likely duplicate.
    Doesn't commit."""
    # LinkedIn's top card reads "Company · School"; keep only the company (in case the reader didn't).
    # "Company + 1 more" (more jobs) -> "Company".
    company = re.sub(r"\s*\+\s*\d+\s+more$", "", company.split(" · ")[0].strip())[:300] or UNKNOWN
    suggestion = None if find_company(db, company) else similar_company(db, company)
    contact = add_contact(db, upload.uploader, name[:200], company, designation[:300])
    contact.suggested_company_id = suggestion.id if suggestion else None
    db.add(ContactUpload(contact_id=contact.id, upload_id=upload.id))
    db.flush()
    same = find_same_person(db, contact)
    contact.duplicate_of_id = same.id if same else None
    return contact


def fill_unknown_companies(db: Session):
    """Read the screenshots of contacts saved as "Unknown" again and fill in the company, where it's found now.
    Nothing else about them changes. Run by hand: ./local.sh fill-companies"""
    unknown = db.scalars(select(Contact).where(Contact.company.has(Company.name == UNKNOWN)).order_by(Contact.id)).all()
    print(f"{len(unknown)} contacts with an unknown company")
    for contact in unknown:
        found = ""
        for upload in contact.uploads:
            try:
                people, _ = extraction.extract(file_path(upload).read_bytes())
            except (extraction.BadOutput, OSError):
                continue
            found = found or next((p.company for p in people if p.name.lower() == contact.name.lower()), "")
        if found:
            suggestion = None if find_company(db, found) else similar_company(db, found)
            contact.suggested_company_id = suggestion.id if suggestion else None
            update_contact(db, contact, {"company": found})
        print(f"{contact.name}: {found or 'still unknown'}", flush=True)


def add_person_by_hand(db: Session, upload: Upload, name: str, designation: str, company: str) -> Contact:
    """Officer types in someone from the screenshot. Stops automatic reading of this upload."""
    contact = add_person(db, upload, name, designation, company)
    upload.extraction_status, upload.error = "done", None
    db.commit()
    return contact


def process(db: Session, upload: Upload) -> bool:
    """Read one pending upload. Returns False if the LLM is unreachable (caller stops for now)."""
    try:
        people, unclear = extraction.extract(file_path(upload).read_bytes())
    except extraction.LLMUnavailable as e:
        log.warning("Reader unavailable, upload %s stays pending: %s", upload.id, e)
        upload.error = "The screenshot reader is offline. It will retry automatically."
        db.commit()
        return False
    except extraction.BadOutput as e:
        upload.attempts += 1
        upload.error = str(e)
        if upload.attempts >= MAX_BAD_ANSWERS:
            upload.extraction_status = "failed"
        db.commit()
        return True

    upload.unclear = unclear
    if not people:
        upload.extraction_status, upload.error = "failed", "No people found in this screenshot"
    else:
        for p in people:
            add_person(db, upload, p.name, p.designation, p.company)
        upload.extraction_status, upload.error = "done", None
    db.commit()
    return True


# One reader at a time per process (the GPU is shared anyway). Across processes (backend + bot), each
# upload is claimed with SELECT ... FOR UPDATE SKIP LOCKED so it is never read twice.
_lock = threading.Lock()


def _claim(db: Session, *where) -> Upload | None:
    return db.scalar(select(Upload).where(Upload.extraction_status == "pending", *where)
                     .order_by(Upload.id).limit(1).with_for_update(skip_locked=True))


def _process_safely(db: Session, upload: Upload) -> bool:
    try:
        return process(db, upload)
    except Exception as e:  # never let one bad file block the queue
        log.exception("Extraction failed for upload %s", upload.id)
        db.rollback()
        upload.extraction_status, upload.error = "failed", f"Couldn't read this screenshot ({e.__class__.__name__})"
        db.commit()
        return True


def run_pending(session_factory=SessionLocal):
    """Read every pending upload once, oldest first. Called right after an upload and every few minutes."""
    with _lock, session_factory() as db:
        seen: list[int] = []
        while upload := _claim(db, Upload.id.notin_(seen)):
            seen.append(upload.id)
            if not _process_safely(db, upload):
                db.commit()
                break  # LLM is down; try again later
    notifications.screenshots_read(session_factory)  # tell the officer about the HoD's batch right away


def read_now(upload_id: int, session_factory=SessionLocal):
    """Read one upload right away (the bot waits for this to reply). No-op if someone else has it."""
    with _lock, session_factory() as db:
        if upload := _claim(db, Upload.id == upload_id):
            _process_safely(db, upload)
        db.commit()
    notifications.screenshots_read(session_factory)
