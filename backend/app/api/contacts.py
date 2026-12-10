from datetime import date

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..db import get_db
from ..models import Company, Contact, User
from ..schemas import (AnswerIn, CompanyOut, CompanyRow, ContactDetail, ContactIn, ContactOut, ContactPatch,
                       DuplicateOf, FollowUpIn, IdsIn, InteractionIn, InteractionOut, StatusIn, StatusOut, TodayOut)
from ..services import contacts as svc
from ..services.dashboard import dashboard as dashboard_numbers, dashboard_timeline, report as report_numbers, section as chart_section
from .auth import current_user, staff

# Phase 1: contacts are officer/admin only. Uploaders get their own view in Phase 2 ("My uploads").
router = APIRouter(prefix="/api", dependencies=[Depends(staff)])
# Counts only, no names: fine for everyone, including the HoD (uploader), to see how outreach is going.
overview = APIRouter(prefix="/api", dependencies=[Depends(current_user)])


def _contact(db: Session, contact_id: int) -> Contact:
    contact = db.get(Contact, contact_id)
    if not contact:
        raise HTTPException(404, "Contact not found")
    return contact


@overview.get("/contacts", response_model=list[ContactOut])  # everyone may look; only staff change
def list_contacts(q: str | None = None, status: str | None = None, company_id: int | None = None,
                  stale: bool = False, section: str | None = None, key: str = "",
                  start: date | None = None, end: date | None = None, db: Session = Depends(get_db)):
    ids = chart_section(section, key, start, end) if section else None  # opened from a dashboard/report bar
    return svc.list_contacts(db, q, status, company_id, stale, ids)


@overview.get("/dashboard")
def dashboard(month: str | None = None, db: Session = Depends(get_db)):
    return {**dashboard_numbers(db, month), "timeline": dashboard_timeline(db, month)}


@router.get("/report")  # officer/admin: what to hand the HoD
def report(start: date, end: date, db: Session = Depends(get_db)):
    r = report_numbers(db, start, end)
    return {**r, "new_contacts": [DuplicateOf.model_validate(c) for c in r["new_contacts"]],
            "results": [ContactOut.model_validate(c) for c in r["results"]],
            "warm_leads": [ContactOut.model_validate(c) for c in r["warm_leads"]]}


@router.get("/today", response_model=TodayOut)
def today(db: Session = Depends(get_db)):
    return svc.today_lists(db)


@router.post("/contacts/hold")
def put_on_hold(body: IdsIn, user: User = Depends(staff), db: Session = Depends(get_db)):
    return {"changed": svc.put_on_hold(db, body.ids, user)}


@router.post("/contacts/reopen")
def reopen(body: IdsIn, user: User = Depends(staff), db: Session = Depends(get_db)):
    return {"changed": svc.reopen(db, body.ids, user)}


@router.post("/contacts", response_model=ContactDetail)
def create_contact(body: ContactIn, user: User = Depends(staff), db: Session = Depends(get_db)):
    return svc.create_contact(db, user, body.name, body.company, body.designation, body.profile_url)


@overview.get("/contacts/{contact_id}", response_model=ContactDetail)
def get_contact(contact_id: int, db: Session = Depends(get_db)):
    return _contact(db, contact_id)


@router.patch("/contacts/{contact_id}", response_model=ContactDetail)
def update_contact(contact_id: int, body: ContactPatch, db: Session = Depends(get_db)):
    return svc.update_contact(db, _contact(db, contact_id), body.model_dump(exclude_unset=True))


@router.delete("/contacts/{contact_id}")
def delete_contact(contact_id: int, db: Session = Depends(get_db)):
    svc.delete_contact(db, _contact(db, contact_id))
    return {"ok": True}


@router.post("/contacts/{contact_id}/status", response_model=StatusOut)
def change_status(contact_id: int, body: StatusIn, user: User = Depends(staff), db: Session = Depends(get_db)):
    contact = _contact(db, contact_id)
    before = contact.status
    svc.change_status(db, contact, body.status, user, body.outcome, body.note)
    suggestion = svc.suggestion_after(db, contact, before)
    return StatusOut.model_validate({**ContactDetail.model_validate(contact).model_dump(), "suggestion": suggestion},
                                    from_attributes=True)


@router.post("/contacts/{contact_id}/nudge", response_model=ContactDetail)
def nudge(contact_id: int, user: User = Depends(staff), db: Session = Depends(get_db)):
    return svc.nudge(db, _contact(db, contact_id), user)


@router.post("/contacts/{contact_id}/follow-up", response_model=ContactDetail)
def follow_up(contact_id: int, body: FollowUpIn, db: Session = Depends(get_db)):
    return svc.set_follow_up(db, _contact(db, contact_id), body.on)


@router.post("/contacts/{contact_id}/interactions", response_model=InteractionOut)
def add_interaction(contact_id: int, body: InteractionIn, user: User = Depends(staff),
                    db: Session = Depends(get_db)):
    return svc.add_interaction(db, _contact(db, contact_id), user, body.direction, body.text, body.occurred_at)


@router.post("/contacts/{contact_id}/company-suggestion", response_model=ContactDetail)
def answer_company_suggestion(contact_id: int, body: AnswerIn, db: Session = Depends(get_db)):
    """yes = move this contact to the suggested existing company."""
    return svc.resolve_company_suggestion(db, _contact(db, contact_id), body.yes)


@router.post("/contacts/{contact_id}/duplicate", response_model=ContactDetail)
def answer_duplicate(contact_id: int, body: AnswerIn, db: Session = Depends(get_db)):
    """yes = same person: merged into the older contact, which is returned."""
    return svc.resolve_duplicate(db, _contact(db, contact_id), body.yes)


@overview.get("/companies", response_model=list[CompanyRow])
def list_companies(db: Session = Depends(get_db)):
    rows = db.execute(select(Company, func.count(Contact.id)).outerjoin(Contact, Contact.company_id == Company.id)
                      .group_by(Company.id).order_by(Company.name))
    return [CompanyRow(id=c.id, name=c.name, contact_count=n) for c, n in rows]


@overview.get("/companies/{company_id}", response_model=CompanyOut)
def get_company(company_id: int, db: Session = Depends(get_db)):
    company = db.get(Company, company_id)
    if not company:
        raise HTTPException(404, "Company not found")
    return company
