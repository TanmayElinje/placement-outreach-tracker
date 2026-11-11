"""uploads.sha256: fingerprint of the file, to refuse the same screenshot sent twice

Revision ID: 0007
Revises: 0006
"""
import hashlib
import os
from pathlib import Path

from alembic import op
import sqlalchemy as sa

revision = '0007'
down_revision = '0006'
branch_labels = None
depends_on = None


def upgrade():
    op.add_column('uploads', sa.Column('sha256', sa.String(64), nullable=True))
    op.create_index('ix_uploads_sha256', 'uploads', ['sha256'])
    # Fingerprint the screenshots already stored, so they count too. Missing files are skipped.
    folder = Path(os.environ.get("UPLOAD_DIR", "screenshots"))
    conn = op.get_bind()
    for upload_id, name in conn.execute(sa.text("SELECT id, file_path FROM uploads")).all():
        path = folder / name
        if path.exists():
            conn.execute(sa.text("UPDATE uploads SET sha256 = :h WHERE id = :i"),
                         {"h": hashlib.sha256(path.read_bytes()).hexdigest(), "i": upload_id})


def downgrade():
    op.drop_index('ix_uploads_sha256', 'uploads')
    op.drop_column('uploads', 'sha256')
