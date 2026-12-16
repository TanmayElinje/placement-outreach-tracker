from datetime import datetime, timezone

from apscheduler.schedulers.background import BackgroundScheduler

from .db import SessionLocal
from .services import notifications
from .services.contacts import auto_close_due
from .services.uploads import run_pending

scheduler = BackgroundScheduler(timezone="Asia/Kolkata")
# Retry screenshots that couldn't be read (LLM down). First run at startup picks up leftovers.
scheduler.add_job(run_pending, "interval", minutes=5, id="extraction_retry", next_run_time=datetime.now(timezone.utc))


def _auto_close():
    with SessionLocal() as db:
        auto_close_due(db)


# Close "nudged twice, no reply for 10 days" contacts just after midnight IST, and at startup in case
# the server was off at midnight.
scheduler.add_job(_auto_close, "cron", hour=0, minute=5, id="auto_close")
scheduler.add_job(_auto_close, "date", run_date=datetime.now(timezone.utc), id="auto_close_startup")

# The officer's notices (bell, Android app, email): the Today list at 09:30 IST. Screenshots the HoD sent are
# announced as soon as they're read (services/uploads.py); this 5-minute check only catches any missed.
scheduler.add_job(notifications.daily, "cron", hour=9, minute=30, id="daily_notice")
scheduler.add_job(notifications.screenshots_read, "interval", minutes=5, id="screenshots_notice")
