from fastapi import APIRouter, Cookie, Depends, HTTPException, Response
from sqlalchemy.orm import Session

from ..db import get_db
from ..models import User
from ..schemas import LoginIn, UserOut
from ..services import users

router = APIRouter(prefix="/api/auth")
COOKIE = "session"


def current_user(session: str | None = Cookie(None), db: Session = Depends(get_db)) -> User:
    user = users.user_from_token(db, session) if session else None
    if not user:
        raise HTTPException(401, "Please log in")
    return user


def require(*roles: str):
    def check(user: User = Depends(current_user)) -> User:
        if user.role not in roles:
            raise HTTPException(403, "You don't have access to this")
        return user
    return check


staff = require("admin", "officer")
admin_only = require("admin")


@router.post("/login", response_model=UserOut)
def login(body: LoginIn, response: Response, db: Session = Depends(get_db)):
    user = users.authenticate(db, body.username, body.password)
    if not user:
        raise HTTPException(401, "Wrong username or password")
    response.set_cookie(COOKIE, users.make_token(user), httponly=True, samesite="lax",
                        max_age=users.TOKEN_DAYS * 86400)
    return user


@router.post("/logout")
def logout(response: Response):
    response.delete_cookie(COOKIE)
    return {"ok": True}


@router.get("/me", response_model=UserOut)
def me(user: User = Depends(current_user)):
    return user
