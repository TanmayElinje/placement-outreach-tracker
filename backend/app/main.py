import os
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles

from .api import auth, contacts, notifications, uploads, users
from .db import SessionLocal
from .scheduler import scheduler
from .services.contacts import DuplicateProfile, ServiceError
from .services.uploads import RepeatedUploads
from .services.users import seed_admin


@asynccontextmanager
async def lifespan(app: FastAPI):
    with SessionLocal() as db:
        seed_admin(db)
    scheduler.start()
    yield
    scheduler.shutdown(wait=False)


app = FastAPI(title="Placement Outreach Tracker", lifespan=lifespan)
for r in (auth.router, contacts.router, contacts.overview, notifications.router, uploads.router, users.router):
    app.include_router(r)

# Without Docker there's no nginx, so the backend also serves the built website (frontend/dist), if present.
# Mounted after the API routes, so /api/... always wins.
WEB_DIR = Path(os.environ.get("WEB_DIR", Path(__file__).resolve().parents[2] / "frontend" / "dist"))
if WEB_DIR.is_dir():
    app.mount("/", StaticFiles(directory=WEB_DIR, html=True), name="web")


@app.exception_handler(ServiceError)
def service_error(request: Request, exc: ServiceError):
    body = {"detail": str(exc)}
    if isinstance(exc, RepeatedUploads):
        body["repeats"] = exc.repeats
    if isinstance(exc, DuplicateProfile):
        body["existing_id"] = exc.existing_id
        return JSONResponse(body, status_code=409)
    return JSONResponse(body, status_code=400)
