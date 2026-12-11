from datetime import date, datetime, timedelta, timezone

from sqlalchemy import BigInteger, DateTime, ForeignKey, String, Text, false
from sqlalchemy.orm import Mapped, mapped_column, relationship

from .db import Base

# Stored exactly as shown in the UI (SPEC §5), so no label mapping anywhere.
STATUSES = ["New", "Request sent", "Connected", "Messaged", "Replied", "Moved offline", "On hold", "Closed"]
OUTCOMES = ["Drive happened", "Hired", "Not hiring", "No response", "Wrong person",
            "Company engaged via another contact"]
ROLES = ["admin", "officer", "uploader"]
STALE_AFTER = timedelta(days=21)  # Request sent this long ago -> hidden from the default list (SPEC §6)


def now():
    return datetime.now(timezone.utc)


class User(Base):
    __tablename__ = "users"
    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(200))
    username: Mapped[str] = mapped_column(String(100), unique=True)
    password_hash: Mapped[str] = mapped_column(String(200))
    role: Mapped[str] = mapped_column(String(20))
    telegram_chat_id: Mapped[int | None] = mapped_column(BigInteger, nullable=True, unique=True)
    is_active: Mapped[bool] = mapped_column(default=True)
    email: Mapped[str | None] = mapped_column(String(200), nullable=True)  # officer's notices, if SMTP is set
    # The Android app's key for reading this officer's notifications in the background (login cookies lapse
    # after 30 idle minutes). Cleared when the admin changes the password.
    app_key: Mapped[str | None] = mapped_column(String(64), nullable=True, unique=True)

    @property
    def telegram_linked(self) -> bool:
        return self.telegram_chat_id is not None

class Company(Base):
    __tablename__ = "companies"
    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(300))
    normalised_name: Mapped[str] = mapped_column(String(300), unique=True)
    contacts: Mapped[list["Contact"]] = relationship(back_populates="company", foreign_keys="Contact.company_id")


class Contact(Base):
    __tablename__ = "contacts"
    id: Mapped[int] = mapped_column(primary_key=True)
    company_id: Mapped[int] = mapped_column(ForeignKey("companies.id"), index=True)
    name: Mapped[str] = mapped_column(String(200))
    designation: Mapped[str] = mapped_column(String(300), default="")
    profile_url: Mapped[str | None] = mapped_column(String(500), unique=True, nullable=True)
    status: Mapped[str] = mapped_column(String(30), default="New", index=True)
    closed_outcome: Mapped[str | None] = mapped_column(String(60), nullable=True)
    offline_note: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, onupdate=now)
    status_changed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    # Reminders (SPEC §6). follow_up_on is the officer's manual date; the rest is worked out by
    # services.contacts.refresh_reminders() and only stored so lists/queries are simple.
    follow_up_on: Mapped[date | None] = mapped_column(nullable=True, index=True)
    last_message_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    nudge_count: Mapped[int] = mapped_column(default=0, server_default="0")
    next_reminder_on: Mapped[date | None] = mapped_column(nullable=True, index=True)
    auto_close_on: Mapped[date | None] = mapped_column(nullable=True, index=True)
    # Flags raised at upload for the officer to confirm (SPEC §7, §8). Cleared once he decides.
    duplicate_of_id: Mapped[int | None] = mapped_column(
        ForeignKey("contacts.id", name="fk_contacts_duplicate_of", ondelete="SET NULL"), nullable=True)
    suggested_company_id: Mapped[int | None] = mapped_column(
        ForeignKey("companies.id", name="fk_contacts_suggested_company", ondelete="SET NULL"), nullable=True)

    company: Mapped[Company] = relationship(back_populates="contacts", foreign_keys=[company_id])
    suggested_company: Mapped[Company | None] = relationship(foreign_keys=[suggested_company_id])
    duplicate_of: Mapped["Contact | None"] = relationship(remote_side=[id])
    interactions: Mapped[list["Interaction"]] = relationship(order_by="Interaction.occurred_at")
    history: Mapped[list["StatusHistory"]] = relationship(order_by="StatusHistory.changed_at")
    uploads: Mapped[list["Upload"]] = relationship(secondary="contact_uploads", viewonly=True,
                                                   order_by="Upload.created_at")

    @property
    def search_url(self) -> str:
        from .services.contacts import linkedin_search_url
        return linkedin_search_url(self.name, self.company.name)

    @property
    def search_name_url(self) -> str:
        from .services.contacts import linkedin_search_url
        return linkedin_search_url(self.name)

    @property
    def google_url(self) -> str:
        from .services.contacts import google_search_url
        return google_search_url(self.name, self.company.name)

    @property
    def stale(self) -> bool:
        changed = self.status_changed_at
        if changed.tzinfo is None:  # SQLite (tests) drops the timezone
            changed = changed.replace(tzinfo=timezone.utc)
        return self.status == "Request sent" and now() - changed > STALE_AFTER

    @property
    def uploaded_by(self) -> list[str]:
        """Everyone who uploaded a screenshot of this person, first uploader first."""
        return list(dict.fromkeys(u.uploader.name for u in self.uploads))


class Upload(Base):
    __tablename__ = "uploads"
    id: Mapped[int] = mapped_column(primary_key=True)
    uploaded_by: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    file_path: Mapped[str] = mapped_column(String(300))
    sha256: Mapped[str | None] = mapped_column(String(64), nullable=True, index=True)  # spots the same file sent again
    source: Mapped[str] = mapped_column(String(10), default="web")  # web / telegram
    extraction_status: Mapped[str] = mapped_column(String(10), default="pending")  # pending / done / failed
    attempts: Mapped[int] = mapped_column(default=0)  # bad LLM answers so far; LLM being down doesn't count
    error: Mapped[str | None] = mapped_column(Text, nullable=True)
    unclear: Mapped[bool] = mapped_column(default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    officer_told: Mapped[bool] = mapped_column(default=False, server_default=false())  # notified once it was read

    uploader: Mapped[User] = relationship()
    contacts: Mapped[list[Contact]] = relationship(secondary="contact_uploads", viewonly=True, order_by="Contact.id")

    @property
    def uploaded_by_name(self) -> str:
        return self.uploader.name


class ContactUpload(Base):
    """Which screenshot(s) a contact came from. Several rows per contact = 'also uploaded by'."""
    __tablename__ = "contact_uploads"
    contact_id: Mapped[int] = mapped_column(ForeignKey("contacts.id", ondelete="CASCADE"), primary_key=True)
    upload_id: Mapped[int] = mapped_column(ForeignKey("uploads.id", ondelete="CASCADE"), primary_key=True)


class Interaction(Base):
    __tablename__ = "interactions"
    id: Mapped[int] = mapped_column(primary_key=True)
    contact_id: Mapped[int] = mapped_column(ForeignKey("contacts.id"), index=True)
    direction: Mapped[str] = mapped_column(String(10))  # sent / received
    text: Mapped[str] = mapped_column(Text)
    occurred_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    logged_by: Mapped[int] = mapped_column(ForeignKey("users.id"))
    logger: Mapped[User] = relationship()

    @property
    def logged_by_name(self) -> str:
        return self.logger.name


class StatusHistory(Base):
    __tablename__ = "status_history"
    id: Mapped[int] = mapped_column(primary_key=True)
    contact_id: Mapped[int] = mapped_column(ForeignKey("contacts.id"), index=True)
    from_status: Mapped[str | None] = mapped_column(String(30), nullable=True)
    to_status: Mapped[str] = mapped_column(String(30))
    changed_by: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)  # None = the app
    changed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, index=True)
    changer: Mapped[User | None] = relationship()

    @property
    def changed_by_name(self) -> str | None:
        return self.changer.name if self.changer else None


class TelegramInvite(Base):
    """One-time code the admin gives a user; they send /start <code> to the bot to link their chat."""
    __tablename__ = "telegram_invites"
    code: Mapped[str] = mapped_column(String(20), primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class Notification(Base):
    """A notice for one officer: the bell in the web app, the Android app, and email."""
    __tablename__ = "notifications"
    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    text: Mapped[str] = mapped_column(Text)
    link: Mapped[str] = mapped_column(String(200), default="")  # page to open, e.g. "today"
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    read_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
