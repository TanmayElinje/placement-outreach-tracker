from datetime import datetime

from fastapi import APIRouter, Depends, Header, HTTPException
from pydantic import BaseModel
from sqlalchemy.orm import Session

from ..db import get_db
from ..models import User
from ..services import notifications as svc
from .auth import require

router = APIRouter(prefix="/api/notifications")
officer = require("officer")


class NoticeOut(BaseModel):
    id: int
    text: str
    link: str
    created_at: datetime
    read: bool


def _out(n) -> NoticeOut:
    return NoticeOut(id=n.id, text=n.text, link=n.link, created_at=n.created_at, read=n.read_at is not None)


@router.get("", response_model=list[NoticeOut])
def mine(user: User = Depends(officer), db: Session = Depends(get_db)):
    return [_out(n) for n in svc.recent(db, user)]


@router.post("/read")
def read_all(user: User = Depends(officer), db: Session = Depends(get_db)):
    svc.mark_read(db, user)
    return {"ok": True}


@router.post("/app-key")
def app_key(user: User = Depends(officer), db: Session = Depends(get_db)):
    key, newest = svc.app_key(db, user)
    return {"key": key, "after": newest}


@router.get("/app", response_model=list[NoticeOut])
def for_app(after: int = 0, x_app_key: str = Header(""), db: Session = Depends(get_db)):
    found = svc.for_app(db, x_app_key, after)
    if found is None:
        raise HTTPException(401, "Sign in again in the app")
    return [_out(n) for n in found]
