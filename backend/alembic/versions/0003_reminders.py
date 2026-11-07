"""reminders

Revision ID: 0003
Revises: 0002
"""
from alembic import op
import sqlalchemy as sa

revision = '0003'
down_revision = '0002'
branch_labels = None
depends_on = None


def upgrade():
    op.add_column('contacts', sa.Column('status_changed_at', sa.DateTime(timezone=True), nullable=True))
    op.execute("UPDATE contacts SET status_changed_at = updated_at")
    op.alter_column('contacts', 'status_changed_at', nullable=False)
    op.add_column('contacts', sa.Column('follow_up_on', sa.Date(), nullable=True))
    op.add_column('contacts', sa.Column('last_message_at', sa.DateTime(timezone=True), nullable=True))
    # Contacts already in Messaged start their no-reply clock from when they got there.
    op.execute("UPDATE contacts SET last_message_at = status_changed_at WHERE status = 'Messaged'")
    op.add_column('contacts', sa.Column('nudge_count', sa.Integer(), server_default='0', nullable=False))
    op.add_column('contacts', sa.Column('next_reminder_on', sa.Date(), nullable=True))
    op.add_column('contacts', sa.Column('auto_close_on', sa.Date(), nullable=True))
    op.create_index('ix_contacts_next_reminder_on', 'contacts', ['next_reminder_on'])
    op.create_index('ix_contacts_auto_close_on', 'contacts', ['auto_close_on'])
    # Messaged contacts get their first reminder 5 days after that (IST date).
    op.execute("UPDATE contacts SET next_reminder_on = "
               "(last_message_at AT TIME ZONE 'Asia/Kolkata')::date + 5 WHERE status = 'Messaged'")
    op.alter_column('status_history', 'changed_by', existing_type=sa.Integer(), nullable=True)


def downgrade():
    op.execute("DELETE FROM status_history WHERE changed_by IS NULL")
    op.alter_column('status_history', 'changed_by', existing_type=sa.Integer(), nullable=False)
    op.drop_index('ix_contacts_auto_close_on', table_name='contacts')
    op.drop_index('ix_contacts_next_reminder_on', table_name='contacts')
    for col in ('auto_close_on', 'next_reminder_on', 'nudge_count', 'last_message_at', 'follow_up_on',
                'status_changed_at'):
        op.drop_column('contacts', col)
