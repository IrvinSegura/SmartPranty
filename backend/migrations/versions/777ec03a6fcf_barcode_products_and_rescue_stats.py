"""barcode products and rescue stats

Revision ID: 777ec03a6fcf
Revises: 14d8b5f76b15
Create Date: 2026-11-22 13:37:16.935972

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = '777ec03a6fcf'
down_revision: Union[str, Sequence[str], None] = '14d8b5f76b15'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Upgrade schema."""
    op.create_table('barcode_products',
    sa.Column('id', sa.Uuid(), nullable=False),
    sa.Column('household_id', sa.Uuid(), nullable=False),
    sa.Column('code', sa.String(length=14), nullable=False),
    sa.Column('display_name', sa.String(length=120), nullable=False),
    sa.Column('catalog_item_id', sa.Uuid(), nullable=True),
    sa.Column('quantity', sa.Numeric(precision=10, scale=3), nullable=False),
    sa.Column('unit', sa.String(length=20), nullable=False),
    sa.Column('location', sa.Enum('fridge', 'freezer', 'pantry', name='storagelocation', native_enum=False, length=32), nullable=False),
    sa.Column('updated_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.ForeignKeyConstraint(['catalog_item_id'], ['catalog_items.id'], ),
    sa.ForeignKeyConstraint(['household_id'], ['households.id'], ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('id'),
    sa.UniqueConstraint('household_id', 'code')
    )
    op.add_column('catalog_items', sa.Column('reference_price', sa.Numeric(precision=10, scale=2), nullable=True))
    # Existing events get the UTC day they were saved; new ones carry the user's local day.
    op.add_column('consumption_events', sa.Column('consumed_on', sa.Date(), nullable=True))
    op.execute("UPDATE consumption_events SET consumed_on = CAST(created_at AS DATE)")
    op.alter_column('consumption_events', 'consumed_on', nullable=False)
    op.create_index(op.f('ix_consumption_events_consumed_on'), 'consumption_events', ['consumed_on'], unique=False)


def downgrade() -> None:
    """Downgrade schema."""
    op.drop_index(op.f('ix_consumption_events_consumed_on'), table_name='consumption_events')
    op.drop_column('consumption_events', 'consumed_on')
    op.drop_column('catalog_items', 'reference_price')
    op.drop_table('barcode_products')
