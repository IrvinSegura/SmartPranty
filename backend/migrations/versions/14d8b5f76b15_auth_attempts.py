"""auth attempts

Revision ID: 14d8b5f76b15
Revises: c45beb70fa64
Create Date: 2026-11-22 13:08:05.614023

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = '14d8b5f76b15'
down_revision: Union[str, Sequence[str], None] = 'c45beb70fa64'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Upgrade schema."""
    op.create_table('auth_attempts',
    sa.Column('id', sa.Uuid(), nullable=False),
    sa.Column('kind', sa.Enum('login', 'register', name='attemptkind', native_enum=False, length=32), nullable=False),
    sa.Column('email', sa.String(length=254), nullable=False),
    sa.Column('ip', sa.String(length=64), nullable=False),
    sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
    sa.PrimaryKeyConstraint('id')
    )
    op.create_index('ix_auth_attempts_kind_email_ip_created_at', 'auth_attempts', ['kind', 'email', 'ip', 'created_at'], unique=False)
    op.create_index('ix_auth_attempts_kind_ip_created_at', 'auth_attempts', ['kind', 'ip', 'created_at'], unique=False)


def downgrade() -> None:
    """Downgrade schema."""
    op.drop_index('ix_auth_attempts_kind_ip_created_at', table_name='auth_attempts')
    op.drop_index('ix_auth_attempts_kind_email_ip_created_at', table_name='auth_attempts')
    op.drop_table('auth_attempts')
