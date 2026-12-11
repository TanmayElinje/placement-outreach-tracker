from datetime import date, datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict

Role = Literal["admin", "officer", "uploader"]


class Orm(BaseModel):
    model_config = ConfigDict(from_attributes=True)


class LoginIn(BaseModel):
    username: str
    password: str


class UserOut(Orm):
    id: int
    name: str
    username: str
    role: Role
    is_active: bool
    telegram_linked: bool
    email: str | None


class InviteOut(BaseModel):
    code: str
    link: str | None  # t.me deep link, if TELEGRAM_BOT_USERNAME is set


class UserIn(BaseModel):
    name: str
    username: str
    password: str
    role: Role


class UserPatch(BaseModel):
    name: str | None = None
    role: Role | None = None
    is_active: bool | None = None
    password: str | None = None
    email: str | None = None


class CompanyOut(Orm):
    id: int
    name: str


class CompanyRow(CompanyOut):
    contact_count: int


class ContactIn(BaseModel):
    name: str
    company: str
    designation: str = ""
    profile_url: str | None = None


class ContactPatch(BaseModel):
    name: str | None = None
    company: str | None = None
    designation: str | None = None
    profile_url: str | None = None


class StatusIn(BaseModel):
    status: str
    outcome: str | None = None
    note: str | None = None


class InteractionIn(BaseModel):
    direction: Literal["sent", "received"]
    text: str
    occurred_at: datetime | None = None


class InteractionOut(Orm):
    id: int
    direction: str
    text: str
    occurred_at: datetime
    logged_by_name: str


class HistoryOut(Orm):
    from_status: str | None
    to_status: str
    changed_at: datetime
    changed_by_name: str | None  # None = done by the app (auto-close)


class UploadBrief(Orm):
    id: int
    uploaded_by_name: str
    source: str
    extraction_status: str
    error: str | None
    unclear: bool
    created_at: datetime


class ContactBrief(Orm):
    id: int
    name: str
    designation: str
    company: CompanyOut
    status: str
    closed_outcome: str | None


class DuplicateOf(ContactBrief):
    created_at: datetime
    uploads: list[UploadBrief]  # empty = added by hand


class ContactOut(ContactBrief):
    profile_url: str | None
    offline_note: str | None
    updated_at: datetime
    search_url: str
    search_name_url: str
    google_url: str
    duplicate_of: DuplicateOf | None
    suggested_company: CompanyOut | None
    follow_up_on: date | None
    next_reminder_on: date | None
    auto_close_on: date | None
    nudge_count: int
    stale: bool
    status_changed_at: datetime


class UploadOut(UploadBrief):
    contacts: list[ContactBrief]


class ContactDetail(ContactOut):
    interactions: list[InteractionOut]
    history: list[HistoryOut]
    uploads: list[UploadBrief]
    uploaded_by: list[str]


class Suggestion(BaseModel):
    kind: Literal["hold", "reopen"]
    contacts: list[ContactBrief]


class StatusOut(ContactDetail):
    suggestion: Suggestion | None = None


class FollowUpIn(BaseModel):
    on: date | None


class IdsIn(BaseModel):
    ids: list[int]


class TodayOut(BaseModel):
    due: list[ContactOut]
    your_move: list[ContactOut]
    new: list[ContactOut]


class PersonIn(BaseModel):
    name: str
    company: str
    designation: str = ""


class AnswerIn(BaseModel):
    yes: bool
