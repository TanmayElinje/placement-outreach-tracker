import os
from datetime import timedelta

import bcrypt
import jwt
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models import ROLES, User, now
from .contacts import ServiceError

JWT_SECRET = os.environ.get("JWT_SECRET", "dev-only-change-me")
TOKEN_DAYS = 7


def hash_password(pw: str) -> str:
    return bcrypt.hashpw(pw.encode(), bcrypt.gensalt()).decode()


def authenticate(db: Session, username: str, password: str) -> User | None:
    user = db.scalar(select(User).where(User.username == username.strip().lower()))
    if user and user.is_active and bcrypt.checkpw(password.encode(), user.password_hash.encode()):
        return user
    return None


def make_token(user: User) -> str:
    return jwt.encode({"sub": str(user.id), "exp": now() + timedelta(days=TOKEN_DAYS)}, JWT_SECRET, "HS256")


def user_from_token(db: Session, token: str) -> User | None:
    try:
        user_id = int(jwt.decode(token, JWT_SECRET, ["HS256"])["sub"])
    except (jwt.PyJWTError, KeyError, ValueError):
        return None
    user = db.get(User, user_id)
    return user if user and user.is_active else None


def create_user(db: Session, name: str, username: str, password: str, role: str) -> User:
    username = username.strip().lower()
    if role not in ROLES:
        raise ServiceError(f"Unknown role: {role}")
    if not (name.strip() and username):
        raise ServiceError("Name and username are required")
    if len(password) < 8:
        raise ServiceError("Password must be at least 8 characters")
    if db.scalar(select(User).where(User.username == username)):
        raise ServiceError("That username is taken")
    user = User(name=name.strip(), username=username, password_hash=hash_password(password), role=role)
    db.add(user)
    db.commit()
    return user


def update_user(db: Session, user: User, fields: dict) -> User:
    """Admin edits: name, role, is_active, password (reset)."""
    if "role" in fields and fields["role"] not in ROLES:
        raise ServiceError(f"Unknown role: {fields['role']}")
    if fields.get("password"):
        if len(fields["password"]) < 8:
            raise ServiceError("Password must be at least 8 characters")
        user.password_hash = hash_password(fields["password"])
    for key in ("name", "role", "is_active"):
        if key in fields and fields[key] is not None:
            setattr(user, key, fields[key])
    db.commit()
    return user


def seed_admin(db: Session):
    """Create the admin from ADMIN_USERNAME / ADMIN_PASSWORD if no user with that name exists."""
    username, password = os.environ.get("ADMIN_USERNAME"), os.environ.get("ADMIN_PASSWORD")
    if username and password and not db.scalar(select(User).where(User.username == username.lower())):
        create_user(db, os.environ.get("ADMIN_NAME", "Admin"), username, password, "admin")
