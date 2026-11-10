from fastapi import APIRouter, Depends, Header, HTTPException, Request, Response
from sqlalchemy.orm import Session

from ..db import get_db
from ..models import User
from ..schemas import LoginIn, UserOut
from ..services import users

router = APIRouter(prefix="/api/auth")

# Several accounts can be signed in in one browser (e.g. officer in one tab, HoD in another):
# one httpOnly cookie per account, "session_<user id>". Each tab says which account it is using with the
# X-Session-User header; requests without it (a brand-new tab, <img> tags) use the most recent login.
PREFIX = "session_"
LAST = "session_last"


def signed_in_users(request: Request, db: Session) -> dict[int, User]:
    """Every account with a valid login cookie in this browser."""
    found = {}
    for name, token in request.cookies.items():
        if name.startswith(PREFIX) and name[len(PREFIX):].isdigit():
            user = users.user_from_token(db, token)
            if user and user.id == int(name[len(PREFIX):]):  # a cookie can only stand for its own account
                found[user.id] = user
    return found


def current_user(request: Request, db: Session = Depends(get_db),
                 x_session_user: str | None = Header(None)) -> User:
    signed_in = signed_in_users(request, db)
    wanted = x_session_user or request.cookies.get(LAST, "")
    user = signed_in.get(int(wanted)) if wanted.isdigit() else None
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


def _set(response: Response, name: str, value: str):
    response.set_cookie(name, value, httponly=True, samesite="lax", max_age=users.TOKEN_DAYS * 86400)


@router.post("/login", response_model=UserOut)
def login(body: LoginIn, response: Response, db: Session = Depends(get_db)):
    """Adds this account to the browser; anyone else already signed in stays signed in."""
    user = users.authenticate(db, body.username, body.password)
    if not user:
        raise HTTPException(401, "Wrong username or password")
    _set(response, f"{PREFIX}{user.id}", users.make_token(user))
    _set(response, LAST, str(user.id))
    response.delete_cookie("session")  # the old single-account cookie
    return user


@router.post("/logout")
def logout(request: Request, response: Response, user: User = Depends(current_user)):
    """Signs out this tab's account only."""
    response.delete_cookie(f"{PREFIX}{user.id}")
    if request.cookies.get(LAST) == str(user.id):
        response.delete_cookie(LAST)
    return {"ok": True}


@router.get("/me", response_model=UserOut)
def me(user: User = Depends(current_user)):
    return user
