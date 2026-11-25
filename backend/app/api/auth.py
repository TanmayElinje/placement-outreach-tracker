import os
from datetime import datetime, timedelta

from fastapi import APIRouter, Depends, Header, HTTPException, Request, Response
from sqlalchemy.orm import Session

from ..db import get_db
from ..models import User, now
from ..schemas import LoginIn, UserOut
from ..services import users

router = APIRouter(prefix="/api/auth")

# Several accounts can be signed in in one browser (e.g. officer in one tab, HoD in another):
# one httpOnly cookie per account, "session_<user id>". Each tab says which account it is using with the
# X-Session-User header; requests without it (a brand-new tab, <img> tags) use the most recent login.
PREFIX = "session_"
LAST = "session_last"
SECURE = os.environ.get("COOKIE_SECURE") == "1"  # set on the public (https) server: cookies never sent over http


def signed_in_users(request: Request, db: Session) -> dict[int, User]:
    """Every account with a valid login cookie in this browser."""
    found = {}
    for name, token in request.cookies.items():
        if name.startswith(PREFIX) and name[len(PREFIX):].isdigit():
            user = users.user_from_token(db, token)
            if user and user.id == int(name[len(PREFIX):]):  # a cookie can only stand for its own account
                found[user.id] = user
    return found


def tab_user(request: Request, db: Session = Depends(get_db), x_session_user: str | None = Header(None)) -> User:
    """The account this tab is using."""
    signed_in = signed_in_users(request, db)
    wanted = x_session_user or request.cookies.get(LAST, "")
    user = signed_in.get(int(wanted)) if wanted.isdigit() else None
    if not user:
        raise HTTPException(401, "Please log in")
    return user


def current_user(response: Response, user: User = Depends(tab_user),
                 x_background: str | None = Header(None)) -> User:
    # Still active: another 30 minutes. Automatic page refreshes (X-Background) don't count as activity.
    if not x_background:
        _set(response, f"{PREFIX}{user.id}", users.make_token(user))
    return user


def require(*roles: str):
    def check(user: User = Depends(current_user)) -> User:
        if user.role not in roles:
            raise HTTPException(403, "You don't have access to this")
        return user
    return check


staff = require("admin", "officer")
admin_only = require("admin")


def _set(response: Response, name: str, value: str):
    response.set_cookie(name, value, httponly=True, samesite="lax", secure=SECURE, max_age=users.IDLE_MINUTES * 60)


# Too many wrong passwords for a username -> that username is locked for a while.
# ponytail: in memory, so a backend restart clears it and it assumes one backend process (true for this app).
MAX_FAILS, LOCK_FOR = 10, timedelta(minutes=15)
_fails: dict[str, tuple[int, datetime]] = {}  # username -> (wrong tries in a row, time of the last one)


@router.post("/login", response_model=UserOut)
def login(body: LoginIn, response: Response, db: Session = Depends(get_db)):
    """Adds this account to the browser; anyone else already signed in stays signed in."""
    key = body.username.strip().lower()
    count, last = _fails.get(key, (0, now()))
    if count >= MAX_FAILS and now() - last < LOCK_FOR:
        raise HTTPException(429, "Too many wrong passwords. Try again in 15 minutes.")
    user = users.authenticate(db, body.username, body.password)
    if not user:
        _fails[key] = (count % MAX_FAILS + 1, now())  # after a lock runs out, counting starts again
        raise HTTPException(401, "Wrong username or password")
    _fails.pop(key, None)
    _set(response, f"{PREFIX}{user.id}", users.make_token(user))
    _set(response, LAST, str(user.id))
    response.delete_cookie("session")  # the old single-account cookie
    return user


@router.post("/logout")
def logout(request: Request, response: Response, user: User = Depends(tab_user)):  # tab_user: don't extend it
    """Signs out this tab's account only."""
    response.delete_cookie(f"{PREFIX}{user.id}")
    if request.cookies.get(LAST) == str(user.id):
        response.delete_cookie(LAST)
    return {"ok": True}


@router.get("/me", response_model=UserOut)
def me(user: User = Depends(current_user)):
    return user
