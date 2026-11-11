from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..db import get_db
from ..models import User
from ..schemas import InviteOut, UserIn, UserOut, UserPatch
from ..services import telegram
from ..services import users as svc
from .auth import admin_only, current_user

router = APIRouter(prefix="/api/users", dependencies=[Depends(admin_only)])


@router.get("", response_model=list[UserOut])
def list_users(db: Session = Depends(get_db)):
    return db.scalars(select(User).order_by(User.name)).all()


@router.post("", response_model=UserOut)
def create_user(body: UserIn, db: Session = Depends(get_db)):
    return svc.create_user(db, body.name, body.username, body.password, body.role)


def _user(db: Session, user_id: int) -> User:
    user = db.get(User, user_id)
    if not user:
        raise HTTPException(404, "User not found")
    return user


@router.patch("/{user_id}", response_model=UserOut)
def update_user(user_id: int, body: UserPatch, db: Session = Depends(get_db), me: User = Depends(current_user)):
    return svc.update_user(db, _user(db, user_id), body.model_dump(exclude_unset=True), me)


@router.delete("/{user_id}")
def delete_user(user_id: int, db: Session = Depends(get_db), me: User = Depends(current_user)):
    svc.delete_user(db, _user(db, user_id), me)
    return {"ok": True}


@router.post("/{user_id}/telegram-invite", response_model=InviteOut)
def telegram_invite(user_id: int, db: Session = Depends(get_db)):
    invite = telegram.create_invite(db, _user(db, user_id))
    return InviteOut(code=invite.code, link=telegram.invite_link(invite.code))


@router.post("/{user_id}/telegram-unlink", response_model=UserOut)
def telegram_unlink(user_id: int, db: Session = Depends(get_db)):
    user = _user(db, user_id)
    user.telegram_chat_id = None
    db.commit()
    return user
