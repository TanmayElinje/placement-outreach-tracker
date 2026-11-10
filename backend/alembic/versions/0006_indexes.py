"""indexes for the columns Today, Contacts and the Dashboard filter on

Revision ID: 0006
Revises: 0005
"""
from alembic import op

revision = '0006'
down_revision = '0005'
branch_labels = None
depends_on = None

INDEXES = [('ix_contacts_status', 'contacts', 'status'),
           ('ix_contacts_follow_up_on', 'contacts', 'follow_up_on'),
           ('ix_contacts_company_id', 'contacts', 'company_id'),
           ('ix_status_history_changed_at', 'status_history', 'changed_at')]


def upgrade():
    for name, table, col in INDEXES:
        op.create_index(name, table, [col])


def downgrade():
    for name, table, _ in INDEXES:
        op.drop_index(name, table)
