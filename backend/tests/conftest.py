import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.db import Base
from app.services.users import create_user


@pytest.fixture
def db():
    engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    Base.metadata.create_all(engine)
    with sessionmaker(engine)() as session:
        yield session


@pytest.fixture
def officer(db):
    return create_user(db, "Officer", "officer", "password1", "officer")


@pytest.fixture
def hod(db):
    return create_user(db, "HoD", "hod", "password1", "uploader")
