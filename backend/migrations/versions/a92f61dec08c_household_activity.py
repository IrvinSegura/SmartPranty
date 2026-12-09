"""household activity

Revision ID: a92f61dec08c
Revises: 777ec03a6fcf
Create Date: 2026-11-22 13:55:25.455075

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'a92f61dec08c'
down_revision: Union[str, Sequence[str], None] = '777ec03a6fcf'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Upgrade schema."""
    op.create_table('activity_events',
    sa.Column('id', sa.Uuid(), nullable=False),
    sa.Column('household_id', sa.Uuid(), nullable=False),
    sa.Column('actor_user_id', sa.Uuid(), nullable=True),
    sa.Column('actor_name', sa.String(length=80), nullable=False),
    sa.Column('kind', sa.Enum('pantry_added', 'pantry_used', 'pantry_discarded', 'pantry_moved', 'shopping_added', 'shopping_checked', 'shopping_checkout', 'member_joined', 'member_left', 'member_removed', 'plan_created', name='activitykind', native_enum=False, length=32), nullable=False),
    sa.Column('subject', sa.String(length=160), nullable=True),
    sa.Column('detail', sa.String(length=40), nullable=True),
    sa.Column('count', sa.Integer(), nullable=False),
    sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
    sa.ForeignKeyConstraint(['actor_user_id'], ['users.id'], ondelete='SET NULL'),
    sa.ForeignKeyConstraint(['household_id'], ['households.id'], ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('id')
    )
    op.create_index('ix_activity_events_household_created_at', 'activity_events', ['household_id', 'created_at'], unique=False)
    op.add_column('household_members', sa.Column('activity_seen_at', sa.DateTime(timezone=True), nullable=True))


def downgrade() -> None:
    """Downgrade schema."""
    op.drop_column('household_members', 'activity_seen_at')
    op.drop_index('ix_activity_events_household_created_at', table_name='activity_events')
    op.drop_table('activity_events')
