"""Contacts, companies, status changes and the message log. The web API is a thin wrapper over these."""
import re
from datetime import date, datetime, timedelta, timezone
from difflib import SequenceMatcher
from urllib.parse import quote, urlsplit

from sqlalchemy import delete, func, or_, select, update
from sqlalchemy.orm import Session

from ..models import (OUTCOMES, STALE_AFTER, STATUSES, Company, Contact, ContactUpload, Interaction,
                      StatusHistory, User, now)


class ServiceError(ValueError):
    pass


class DuplicateProfile(ServiceError):
    def __init__(self, existing: Contact):
        super().__init__(f"This profile already belongs to {existing.name} (contact #{existing.id})")
        self.existing_id = existing.id


# ---- LinkedIn helpers (the only LinkedIn code allowed: build a URL, normalise a pasted one) ----

def search_name(name: str) -> str:
    """Name as people would type it: no '(She/Her)', no ', PHR', no stray dots ('Balaji. M' -> 'Balaji M')."""
    name = re.sub(r"\(.*?\)", " ", name).split(",")[0]
    return " ".join(re.findall(r"[\w'-]+", name))


def search_company(company: str) -> str:
    """The first two meaningful words of the company. LinkedIn only returns profiles containing every
    keyword, so 'Peocit Software Solutions Pune' or 'Jaysynth Orgochem Limited' would find nobody.
    Empty when it looks like a location ('Thane, Maharashtra, India') or is unknown."""
    if "," in company or company.strip().lower() == "unknown":
        return ""
    words = [w for w in re.findall(r"\w+", company) if w.lower() not in LEGAL_WORDS]
    return " ".join(words[:2])


def linkedin_search_url(name: str, company: str = "") -> str:
    keywords = f"{search_name(name)} {search_company(company)}".strip()
    return "https://www.linkedin.com/search/results/people/?keywords=" + quote(keywords)


def google_search_url(name: str, company: str) -> str:
    """Fallback when LinkedIn's own search misses: Google, limited to LinkedIn profile pages."""
    q = f'site:linkedin.com/in "{search_name(name)}" {search_company(company)}'.strip()
    return "https://www.google.com/search?q=" + quote(q)


def normalise_profile_url(url: str) -> str:
    """Lowercase, drop query/fragment and trailing slash (SPEC §8). Also unifies scheme/host
    so 'linkedin.com/in/x' and 'https://www.linkedin.com/in/x/?utm=1' compare equal."""
    url = url.strip().lower()
    if not url.startswith(("http://", "https://")):
        url = "https://" + url
    parts = urlsplit(url)
    host = parts.hostname or ""
    if not (host == "linkedin.com" or host.endswith(".linkedin.com")):
        raise ServiceError("That doesn't look like a LinkedIn profile link")
    path = parts.path.rstrip("/")
    if not path:
        raise ServiceError("That doesn't look like a LinkedIn profile link")
    return "https://www.linkedin.com" + path


# ---- Companies ----

def normalise_company(name: str) -> str:
    return re.sub(r"\s+", " ", re.sub(r"[^\w\s]", " ", name.lower())).strip()


LEGAL_WORDS = {"ltd", "limited", "pvt", "private", "inc", "llp", "llc", "corp", "corporation", "co", "plc",
               "gmbh", "india"}


def _core_name(name: str) -> str:
    return " ".join(w for w in normalise_company(name).split() if w not in LEGAL_WORDS)


def similar_company(db: Session, name: str, exclude_id: int | None = None) -> Company | None:
    """Existing company whose name is close to `name` ("Infosys Ltd" ~ "Infosys"), for the officer to confirm."""
    core = _core_name(name)
    if not core:
        return None
    # ponytail: scans every company in Python; fine for a few thousand, add pg_trgm if it ever gets slow.
    best, best_score = None, 0.0
    for company in db.scalars(select(Company).where(Company.id != exclude_id)):
        score = SequenceMatcher(None, core, _core_name(company.name)).ratio()
        if score > best_score:
            best, best_score = company, score
    return best if best_score >= 0.85 else None


def find_company(db: Session, name: str) -> Company | None:
    return db.scalar(select(Company).where(Company.normalised_name == normalise_company(name)))


def get_or_create_company(db: Session, name: str) -> Company:
    name = name.strip()
    key = normalise_company(name)
    if not key:
        raise ServiceError("Company is required")
    company = db.scalar(select(Company).where(Company.normalised_name == key))
    if not company:
        company = Company(name=name, normalised_name=key)
        db.add(company)
        db.flush()
    return company


# ---- Contacts ----

def _checked_profile_url(db: Session, url: str | None, contact_id: int | None = None) -> str | None:
    """Normalised URL, or None if blank. Raises DuplicateProfile if another contact has it."""
    if not url or not url.strip():
        return None
    norm = normalise_profile_url(url)
    existing = db.scalar(select(Contact).where(Contact.profile_url == norm, Contact.id != contact_id))
    if existing:
        raise DuplicateProfile(existing)
    return norm


def _required(value: str, label: str) -> str:
    if not value.strip():
        raise ServiceError(f"{label} is required")
    return value.strip()


def add_contact(db: Session, user: User, name: str, company: str, designation: str = "",
                profile_url: str | None = None) -> Contact:
    """Create a New contact without committing (callers that add several at once commit together)."""
    contact = Contact(name=_required(name, "Name"), designation=designation.strip(), status="New",
                      status_changed_at=now(),
                      profile_url=_checked_profile_url(db, profile_url),
                      company=get_or_create_company(db, company))
    db.add(contact)
    db.flush()
    db.add(StatusHistory(contact_id=contact.id, from_status=None, to_status="New", changed_by=user.id,
                         changed_at=now()))
    return contact


def create_contact(db: Session, user: User, name: str, company: str, designation: str = "",
                   profile_url: str | None = None) -> Contact:
    contact = add_contact(db, user, name, company, designation, profile_url)
    db.commit()
    return contact


UNKNOWN = "Unknown"  # company name when the screenshot didn't show one


def find_same_person(db: Session, contact: Contact) -> Contact | None:
    """Oldest other contact with the same name at the same (or suggested) company (SPEC §8).
    If either company is Unknown (the reader missed it), the same name is enough to ask."""
    same = [Contact.id != contact.id, func.lower(Contact.name) == contact.name.lower()]
    if contact.company.name != UNKNOWN:
        company_ids = {contact.company_id, contact.suggested_company_id} - {None}
        same.append(or_(Contact.company_id.in_(company_ids), Contact.company.has(Company.name == UNKNOWN)))
    return db.scalar(select(Contact).where(*same).order_by(Contact.id))


def _delete_company_if_empty(db: Session, company: Company):
    db.flush()
    if not db.scalar(select(func.count()).select_from(Contact).where(
            or_(Contact.company_id == company.id, Contact.suggested_company_id == company.id))):
        db.delete(company)


def resolve_company_suggestion(db: Session, contact: Contact, accept: bool) -> Contact:
    """Officer answers "Did you mean <existing company>?"."""
    suggested = contact.suggested_company
    contact.suggested_company_id = None
    if accept and suggested:
        old = contact.company
        contact.company = suggested
        _delete_company_if_empty(db, old)
    db.commit()
    return contact


def delete_contact(db: Session, contact: Contact):
    """Remove a contact added by mistake (or a leftover duplicate) with its messages and status history.
    The screenshot it came from stays."""
    cid, company = contact.id, contact.company
    db.execute(update(Contact).where(Contact.duplicate_of_id == cid).values(duplicate_of_id=None))
    for table in (Interaction, StatusHistory, ContactUpload):
        db.execute(delete(table).where(table.contact_id == cid))
    db.expire(contact, ["history", "interactions", "uploads"])
    db.delete(contact)
    _delete_company_if_empty(db, company)
    db.commit()


def resolve_duplicate(db: Session, contact: Contact, same_person: bool) -> Contact:
    """Officer answers "Is this the same person as <older contact>?". If yes, the older contact is kept,
    gets this one's screenshots ("also uploaded by") and messages, and this one is deleted.
    Returns the contact that remains."""
    keep = contact.duplicate_of
    if not same_person or not keep:
        contact.duplicate_of_id = None
        db.commit()
        return contact
    already = set(db.scalars(select(ContactUpload.upload_id).where(ContactUpload.contact_id == keep.id)))
    for link in db.scalars(select(ContactUpload).where(ContactUpload.contact_id == contact.id)).all():
        if link.upload_id in already:
            db.delete(link)
        else:
            link.contact_id = keep.id
    db.execute(update(Interaction).where(Interaction.contact_id == contact.id).values(contact_id=keep.id))
    db.execute(delete(StatusHistory).where(StatusHistory.contact_id == contact.id))
    if not keep.profile_url and contact.profile_url:
        url, contact.profile_url = contact.profile_url, None
        db.flush()
        keep.profile_url = url
    company = contact.company
    db.expire(contact, ["history", "interactions"])  # bulk-changed above; don't let the ORM touch stale rows
    db.delete(contact)
    if company.id != keep.company_id:
        _delete_company_if_empty(db, company)
    keep.updated_at = now()
    db.commit()
    db.expire(keep)
    return keep


def update_contact(db: Session, contact: Contact, fields: dict) -> Contact:
    """`fields` holds only what the officer changed: name, designation, company, profile_url."""
    if "profile_url" in fields:
        contact.profile_url = _checked_profile_url(db, fields["profile_url"], contact.id)
    if "name" in fields:
        contact.name = _required(fields["name"], "Name")
    if "designation" in fields:
        contact.designation = fields["designation"].strip()
    if "company" in fields:
        old = contact.company
        contact.company = get_or_create_company(db, fields["company"])
        if old.id != contact.company.id:
            _delete_company_if_empty(db, old)  # e.g. a misread name the officer just corrected
    db.commit()
    return contact


# ---- Reminders (SPEC §6) ----

IST = timezone(timedelta(hours=5, minutes=30))  # India has no DST, so a fixed offset is exact
FIRST_REMINDER = timedelta(days=5)   # after the officer's message
NEXT_REMINDER = timedelta(days=10)   # after nudge 1; after nudge 2 this is when it auto-closes
MAX_NUDGES = 2
OPEN_STATUSES = ["New", "Request sent", "Connected", "Messaged", "Replied"]


def _utc(dt: datetime) -> datetime:
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)  # SQLite (tests) drops the timezone


def ist_date(dt: datetime) -> date:
    return _utc(dt).astimezone(IST).date()


def today_ist() -> date:
    return ist_date(now())


def refresh_reminders(contact: Contact):
    """Work out next_reminder_on / auto_close_on from the contact's state. Called after anything that
    could change them: status change, nudge, follow-up date, logged reply."""
    contact.next_reminder_on = contact.auto_close_on = None
    if contact.follow_up_on:  # the officer's own date always wins, and stops the automatic rule
        contact.next_reminder_on = contact.follow_up_on
        return
    if contact.status != "Messaged" or not contact.last_message_at:
        return  # only "Messaged with no reply" gets automatic reminders; On hold / Closed never do
    sent = _utc(contact.last_message_at)
    if any(i.direction == "received" and _utc(i.occurred_at) >= sent for i in contact.interactions):
        return  # they replied (logged) after our last message
    day = ist_date(sent)
    if contact.nudge_count == 0:
        contact.next_reminder_on = day + FIRST_REMINDER
    elif contact.nudge_count < MAX_NUDGES:
        contact.next_reminder_on = day + NEXT_REMINDER
    else:
        contact.auto_close_on = day + NEXT_REMINDER


def _clear_passed_follow_up(contact: Contact):
    """A manual date that has come is done once the officer acts on the contact. Future dates stay."""
    if contact.follow_up_on and contact.follow_up_on <= today_ist():
        contact.follow_up_on = None


def change_status(db: Session, contact: Contact, to_status: str, user: User | None,
                  outcome: str | None = None, note: str | None = None) -> Contact:
    """The single entry point for status changes (CLAUDE.md). Any status -> any status is allowed.
    Writes status history and recalculates reminders. user=None means the app did it (auto-close)."""
    if to_status not in STATUSES:
        raise ServiceError(f"Unknown status: {to_status}")
    if to_status == "Closed":
        if outcome not in OUTCOMES:
            raise ServiceError("Pick an outcome to close this contact")
        contact.closed_outcome = outcome
    else:
        contact.closed_outcome = None
    if to_status == "Moved offline":
        if not (note and note.strip()):
            raise ServiceError("Add a short note, e.g. 'Shared HR email'")
        contact.offline_note = note.strip()

    if to_status != contact.status:
        db.add(StatusHistory(contact_id=contact.id, from_status=contact.status, to_status=to_status,
                             changed_by=user.id if user else None, changed_at=now()))
        contact.status = to_status
        contact.status_changed_at = now()
        if to_status == "Messaged":  # a fresh message: the no-reply clock starts again
            contact.last_message_at, contact.nudge_count = now(), 0
    if user:
        _clear_passed_follow_up(contact)
    refresh_reminders(contact)
    contact.updated_at = now()
    db.commit()
    return contact


def nudge(db: Session, contact: Contact, user: User) -> Contact:
    """Officer nudged them on LinkedIn. Counts as a new message (SPEC §6)."""
    if contact.status != "Messaged":
        raise ServiceError("Nudged is only for contacts in Messaged")
    if contact.nudge_count >= MAX_NUDGES:
        raise ServiceError("Already nudged twice. It closes as No response if there is still no reply.")
    contact.nudge_count += 1
    contact.last_message_at = now()
    contact.interactions.append(Interaction(direction="sent", text=f"Nudged ({contact.nudge_count} of {MAX_NUDGES})",
                                            occurred_at=now(), logged_by=user.id))
    _clear_passed_follow_up(contact)
    refresh_reminders(contact)
    contact.updated_at = now()
    db.commit()
    return contact


def set_follow_up(db: Session, contact: Contact, on: date | None) -> Contact:
    contact.follow_up_on = on
    refresh_reminders(contact)
    db.commit()
    return contact


def auto_close_due(db: Session) -> int:
    """Daily: Messaged contacts nudged twice with no reply for 10 days -> Closed, No response."""
    due = db.scalars(select(Contact).where(Contact.status == "Messaged", Contact.auto_close_on <= today_ist())).all()
    for contact in due:
        change_status(db, contact, "Closed", None, outcome="No response")
    return len(due)


# Statuses where the next step is the officer's, but no automatic reminder exists (SPEC §6 only covers Messaged).
YOUR_MOVE = ("Connected", "Replied", "Moved offline")


def today_lists(db: Session) -> dict[str, list[Contact]]:
    """The officer's Today screen: follow-ups due today or overdue; contacts waiting on him (accepted but not
    messaged, replied, talking offline), longest-waiting first; and New contacts to process.
    A contact with its own "Follow up on" date isn't in "your move": it shows up under "due" on that date."""
    due = db.scalars(select(Contact).where(Contact.next_reminder_on <= today_ist())
                     .order_by(Contact.next_reminder_on, Contact.id)).all()
    your_move = db.scalars(select(Contact).where(Contact.status.in_(YOUR_MOVE), Contact.follow_up_on.is_(None))
                           .order_by(Contact.status_changed_at, Contact.id)).all()
    new = db.scalars(select(Contact).where(Contact.status == "New").order_by(Contact.created_at)).all()
    return {"due": list(due), "your_move": list(your_move), "new": list(new)}


# ---- Company-wide suggestions (SPEC §7): the app suggests, the officer confirms ----

def suggestion_contacts(db: Session, contact: Contact, kind: str) -> list[Contact]:
    """Who a hold/reopen suggestion for this contact's company would cover right now."""
    same_company = select(Contact).where(Contact.company_id == contact.company_id, Contact.id != contact.id)
    if kind == "hold" and contact.status == "Moved offline":
        return list(db.scalars(same_company.where(Contact.status.in_(OPEN_STATUSES))))
    if (kind == "reopen" and contact.status == "Closed" and contact.closed_outcome in ("Not hiring", "No response")
            and not db.scalar(same_company.where(Contact.status == "Moved offline"))):
        return list(db.scalars(same_company.where(Contact.status == "On hold")))
    return []


def suggestion_after(db: Session, contact: Contact, from_status: str) -> dict | None:
    if contact.status == from_status:
        return None
    for kind in ("hold", "reopen"):
        if found := suggestion_contacts(db, contact, kind):
            return {"kind": kind, "contacts": found}
    return None


def put_on_hold(db: Session, ids: list[int], user: User) -> int:
    contacts = db.scalars(select(Contact).where(Contact.id.in_(ids), Contact.status.in_(OPEN_STATUSES))).all()
    for c in contacts:
        change_status(db, c, "On hold", user)
    return len(contacts)


def reopen(db: Session, ids: list[int], user: User) -> int:
    """Put On hold contacts back to the status they had before."""
    contacts = db.scalars(select(Contact).where(Contact.id.in_(ids), Contact.status == "On hold")).all()
    for c in contacts:
        before = db.scalar(select(StatusHistory.from_status).where(
            StatusHistory.contact_id == c.id, StatusHistory.to_status == "On hold")
            .order_by(StatusHistory.changed_at.desc(), StatusHistory.id.desc()))
        change_status(db, c, before if before in OPEN_STATUSES else "New", user)
    return len(contacts)


def add_interaction(db: Session, contact: Contact, user: User, direction: str, text: str,
                    occurred_at: datetime | None = None) -> Interaction:
    if direction not in ("sent", "received"):
        raise ServiceError("Direction must be sent or received")
    if not text.strip():
        raise ServiceError("Message text is empty")
    item = Interaction(direction=direction, text=text.strip(), occurred_at=occurred_at or now(), logged_by=user.id)
    contact.interactions.append(item)
    refresh_reminders(contact)  # a logged reply stops the no-reply reminders
    db.commit()
    return item


def list_contacts(db: Session, q: str | None = None, status: str | None = None,
                  company_id: int | None = None, stale: bool = False, ids=None) -> list[Contact]:
    """Stale requests (Request sent > 21 days) only show under the Stale filter, when searching, or when
    opened from a chart (ids: a select of contact ids, see dashboard.section)."""
    stmt = select(Contact).join(Contact.company).order_by(Contact.updated_at.desc())
    is_stale = (Contact.status == "Request sent") & (Contact.status_changed_at < now() - STALE_AFTER)
    if stale:
        stmt = stmt.where(is_stale)
    elif not q and ids is None:
        stmt = stmt.where(~is_stale)
    if ids is not None:
        stmt = stmt.where(Contact.id.in_(ids))
    if q:
        like = f"%{q.strip()}%"
        stmt = stmt.where(or_(Contact.name.ilike(like), Contact.designation.ilike(like), Company.name.ilike(like)))
    if status:
        stmt = stmt.where(Contact.status == status)
    if company_id:
        stmt = stmt.where(Contact.company_id == company_id)
    return list(db.scalars(stmt))
