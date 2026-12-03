from fastapi import APIRouter, BackgroundTasks, Depends, File, HTTPException, Request, UploadFile
from fastapi.responses import FileResponse
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..db import get_db
from ..models import Upload, User
from ..schemas import ContactDetail, PersonIn, UploadOut
from ..services import uploads as svc
from ..services.contacts import ServiceError
from .auth import current_user, signed_in_users, staff

router = APIRouter(prefix="/api/uploads")


def _visible_upload(db: Session, upload_id: int, user: User) -> Upload:
    """Uploaders only see their own uploads; officer/admin see all."""
    upload = db.get(Upload, upload_id)
    if not upload or (user.role == "uploader" and upload.uploaded_by != user.id):
        raise HTTPException(404, "Upload not found")
    return upload


@router.post("", response_model=list[UploadOut])
async def upload(background: BackgroundTasks, files: list[UploadFile] = File(...),
                 user: User = Depends(current_user), db: Session = Depends(get_db)):
    blobs = [(f.filename, await f.read(svc.MAX_BYTES + 1)) for f in files]
    for name, data in blobs:  # check everything before saving anything
        if not svc.image_ext(data) or len(data) > svc.MAX_BYTES:
            raise ServiceError(f"{name}: only PNG, JPEG or WebP screenshots up to 10 MB")
    svc.check_not_repeated(db, blobs)
    saved = [svc.save_upload(db, user, data) for _, data in blobs]
    background.add_task(svc.run_pending)
    return saved


@router.get("", response_model=list[UploadOut])
def list_uploads(ids: str | None = None, user: User = Depends(current_user), db: Session = Depends(get_db)):
    # ponytail: newest 200 only; add paging when someone needs older ones here (contacts list has them all).
    stmt = select(Upload).order_by(Upload.id.desc()).limit(200)
    if user.role == "uploader":
        stmt = stmt.where(Upload.uploaded_by == user.id)
    if ids:
        stmt = stmt.where(Upload.id.in_([int(i) for i in ids.split(",") if i.isdigit()]))
    return [u for u in db.scalars(stmt) if svc.listed(u)]


@router.get("/{upload_id}/file")
def upload_file(upload_id: int, request: Request, db: Session = Depends(get_db)):
    # Everyone can see every contact (and so its screenshot); any account signed in in this browser will do,
    # since <img> tags can't say which tab's account they belong to.
    upload = db.get(Upload, upload_id)
    if not upload or not signed_in_users(request, db):
        raise HTTPException(404, "Upload not found")
    path = svc.file_path(upload)
    if not path.exists():
        raise HTTPException(404, "Screenshot file is missing")
    return FileResponse(path)


@router.post("/{upload_id}/contacts", response_model=ContactDetail)
def add_person(upload_id: int, body: PersonIn, user: User = Depends(staff), db: Session = Depends(get_db)):
    upload = _visible_upload(db, upload_id, user)
    return svc.add_person_by_hand(db, upload, body.name, body.designation, body.company)
