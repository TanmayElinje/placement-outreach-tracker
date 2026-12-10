"""Dashboard numbers (SPEC §10.1 #8). Activity counts come from status history, so a month shows
what happened in that month; the status breakdown is where everyone stood at the end of that month
(right now for the current month or all time)."""
from datetime import date, datetime, timedelta, timezone

from sqlalchemy import distinct, func, select
from sqlalchemy.orm import Session

from ..models import OUTCOMES, STATUSES, Company, Contact, StatusHistory
from .contacts import IST, ServiceError

CONTACTED = ("Request sent", "Messaged")  # the officer reached out


def _month_range(month: str) -> tuple[datetime, datetime]:
    """'2026-11' -> start/end of that month in IST."""
    try:
        start = date.fromisoformat(month + "-01")
    except ValueError:
        raise ServiceError("Month must look like 2026-11")
    return _range(start, date(start.year + start.month // 12, start.month % 12 + 1, 1))


def _range(start: date, end: date) -> tuple[datetime, datetime]:
    """IST days [start, end) -> UTC datetimes."""
    return tuple(datetime.combine(d, datetime.min.time(), IST).astimezone(timezone.utc) for d in (start, end))


def dashboard(db: Session, month: str | None = None, period: tuple[datetime, datetime] | None = None) -> dict:
    in_period = []
    closed_period = []
    if month:
        period = _month_range(month)
    if period:
        start, end = period
        in_period = [StatusHistory.changed_at >= start, StatusHistory.changed_at < end]
        closed_period = [Contact.status_changed_at >= start, Contact.status_changed_at < end]

    def reached(*statuses: str) -> int:
        return db.scalar(select(func.count(distinct(StatusHistory.contact_id)))
                         .where(StatusHistory.to_status.in_(statuses), *in_period))

    closed = dict(db.execute(select(Contact.closed_outcome, func.count()).where(Contact.status == "Closed", *closed_period)
                             .group_by(Contact.closed_outcome)).all())
    if period:
        # Each person's last status change before the month ended (history ids grow with time).
        last = (select(func.max(StatusHistory.id)).join(Contact, Contact.id == StatusHistory.contact_id)
                .where(StatusHistory.changed_at < end).group_by(StatusHistory.contact_id))
        rows = select(StatusHistory.to_status, func.count()).where(StatusHistory.id.in_(last)).group_by(StatusHistory.to_status)
    else:
        rows = select(Contact.status, func.count()).group_by(Contact.status)
    by_status = dict(db.execute(rows).all())
    return {
        "month": month,
        "contacted": reached(*CONTACTED),
        "replied": reached("Replied"),
        "moved_offline": reached("Moved offline"),
        "closed_by_outcome": {o: closed.get(o, 0) for o in OUTCOMES},
        "by_status": {s: by_status.get(s, 0) for s in STATUSES},
        "pending_requests": by_status.get("Request sent", 0),
    }


def report(db: Session, first: date, last: date) -> dict:
    """The officer's report for the HoD: dashboard figures for any IST date range (both days included),
    plus who was added, the results (closed, best outcomes first), the warm leads (replied or moved
    offline) and the companies reached."""
    if last < first:
        raise ServiceError("The To date is before the From date")
    start, end = _range(first, last + timedelta(days=1))
    added = db.scalars(select(Contact).where(Contact.created_at >= start, Contact.created_at < end)
                       .order_by(Contact.created_at)).all()
    closed = db.scalars(select(Contact).where(Contact.status == "Closed", Contact.status_changed_at >= start,
                                              Contact.status_changed_at < end)).all()

    def reached(*statuses: str):  # who moved to any of these statuses in the period
        return (select(StatusHistory.contact_id).where(StatusHistory.to_status.in_(statuses),
                StatusHistory.changed_at >= start, StatusHistory.changed_at < end))

    warm = db.scalars(select(Contact).where(Contact.id.in_(reached("Replied", "Moved offline")))
                      .order_by(Contact.status_changed_at.desc())).all()
    companies = db.scalars(select(Company.name).join(Contact, Contact.company_id == Company.id)
                           .where(Contact.id.in_(reached(*CONTACTED))).distinct().order_by(Company.name)).all()
    return {**dashboard(db, period=(start, end)), "new_contacts": added,
            "results": sorted(closed, key=lambda c: OUTCOMES.index(c.closed_outcome) if c.closed_outcome in OUTCOMES else 99),
            "warm_leads": warm, "companies_reached": companies}
