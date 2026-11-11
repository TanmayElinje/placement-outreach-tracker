from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse

from .api import auth, contacts, uploads, users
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
for r in (auth.router, contacts.router, contacts.overview, uploads.router, users.router):
    app.include_router(r)


@app.exception_handler(ServiceError)
def service_error(request: Request, exc: ServiceError):
    body = {"detail": str(exc)}
    if isinstance(exc, RepeatedUploads):
        body["repeats"] = exc.repeats
    if isinstance(exc, DuplicateProfile):
        body["existing_id"] = exc.existing_id
        return JSONResponse(body, status_code=409)
    return JSONResponse(body, status_code=400)
