"""remove companies nobody points to (left behind when a contact's company was corrected by hand)

Revision ID: 0008
Revises: 0007
"""
from alembic import op

revision = '0008'
down_revision = '0007'
branch_labels = None
depends_on = None


def upgrade():
    op.execute("""
        DELETE FROM companies co
        WHERE NOT EXISTS (SELECT 1 FROM contacts c WHERE c.company_id = co.id OR c.suggested_company_id = co.id)
    """)


def downgrade():
    pass  # nothing to bring back: they had no contacts
