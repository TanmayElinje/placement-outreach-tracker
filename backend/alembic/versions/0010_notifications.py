"""notifications for the officer: bell, Android app, email

Revision ID: 0010
Revises: 0009
"""
from alembic import op
import sqlalchemy as sa

revision = '0010'
down_revision = '0009'
branch_labels = None
depends_on = None


def upgrade():
    op.add_column('users', sa.Column('email', sa.String(length=200), nullable=True))
    op.add_column('users', sa.Column('app_key', sa.String(length=64), nullable=True))
    op.create_unique_constraint('uq_users_app_key', 'users', ['app_key'])
    # Screenshots already in count as told, so the first run doesn't announce all of them.
    op.add_column('uploads', sa.Column('officer_told', sa.Boolean(), nullable=False, server_default=sa.true()))
    op.alter_column('uploads', 'officer_told', server_default=sa.false())
    op.create_table('notifications',
    sa.Column('id', sa.Integer(), nullable=False),
    sa.Column('user_id', sa.Integer(), nullable=False),
    sa.Column('text', sa.Text(), nullable=False),
    sa.Column('link', sa.String(length=200), nullable=False),
    sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
    sa.Column('read_at', sa.DateTime(timezone=True), nullable=True),
    sa.ForeignKeyConstraint(['user_id'], ['users.id'], ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('id')
    )
    op.create_index('ix_notifications_user_id', 'notifications', ['user_id'])


def downgrade():
    op.drop_table('notifications')
    op.drop_column('uploads', 'officer_told')
    op.drop_constraint('uq_users_app_key', 'users')
    op.drop_column('users', 'app_key')
    op.drop_column('users', 'email')
