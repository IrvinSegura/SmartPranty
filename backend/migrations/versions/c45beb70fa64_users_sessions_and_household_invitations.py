"""users, sessions and household invitations

Deletes existing household_members rows (the MVP never wrote any) because members now need a user account.
Households created before this have no members; recover them with app.modules.households.claim_orphans.

Revision ID: c45beb70fa64
Revises: 2267434d0a98
Create Date: 2026-11-22 12:40:25.716166

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'c45beb70fa64'
down_revision: Union[str, Sequence[str], None] = '2267434d0a98'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

MEMBER_USER_FK = 'fk_household_members_user_id_users'


def upgrade() -> None:
    """Upgrade schema."""
    op.create_table('users',
    sa.Column('id', sa.Uuid(), nullable=False),
    sa.Column('email', sa.String(length=254), nullable=False),
    sa.Column('display_name', sa.String(length=80), nullable=False),
    sa.Column('password_hash', sa.String(length=255), nullable=False),
    sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.PrimaryKeyConstraint('id'),
    sa.UniqueConstraint('email')
    )
    op.create_table('auth_sessions',
    sa.Column('id', sa.Uuid(), nullable=False),
    sa.Column('user_id', sa.Uuid(), nullable=False),
    sa.Column('token_hash', sa.String(length=64), nullable=False),
    sa.Column('expires_at', sa.DateTime(timezone=True), nullable=False),
    sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.ForeignKeyConstraint(['user_id'], ['users.id'], ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('id'),
    sa.UniqueConstraint('token_hash')
    )
    op.create_index(op.f('ix_auth_sessions_user_id'), 'auth_sessions', ['user_id'], unique=False)
    op.create_table('household_invitations',
    sa.Column('id', sa.Uuid(), nullable=False),
    sa.Column('household_id', sa.Uuid(), nullable=False),
    sa.Column('created_by_user_id', sa.Uuid(), nullable=True),
    sa.Column('code', sa.String(length=16), nullable=False),
    sa.Column('expires_at', sa.DateTime(timezone=True), nullable=False),
    sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.ForeignKeyConstraint(['created_by_user_id'], ['users.id'], ondelete='SET NULL'),
    sa.ForeignKeyConstraint(['household_id'], ['households.id'], ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('id'),
    sa.UniqueConstraint('code')
    )
    op.create_index(op.f('ix_household_invitations_household_id'), 'household_invitations', ['household_id'], unique=False)

    # Members now point at a user account. The MVP never wrote this table, so any row has no user to point at.
    op.execute('DELETE FROM household_members')
    op.add_column('household_members', sa.Column('user_id', sa.Uuid(), nullable=False))
    op.add_column('household_members', sa.Column('role', sa.Enum('owner', 'member', name='memberrole', native_enum=False, length=32), nullable=False))
    op.create_index(op.f('ix_household_members_user_id'), 'household_members', ['user_id'], unique=False)
    op.create_unique_constraint('uq_household_members_household_user', 'household_members', ['household_id', 'user_id'])
    op.create_foreign_key(MEMBER_USER_FK, 'household_members', 'users', ['user_id'], ['id'], ondelete='CASCADE')
    op.drop_column('household_members', 'display_name')


def downgrade() -> None:
    """Downgrade schema."""
    op.execute('DELETE FROM household_members')
    op.add_column('household_members', sa.Column('display_name', sa.VARCHAR(length=80), nullable=False))
    op.drop_constraint(MEMBER_USER_FK, 'household_members', type_='foreignkey')
    op.drop_constraint('uq_household_members_household_user', 'household_members', type_='unique')
    op.drop_index(op.f('ix_household_members_user_id'), table_name='household_members')
    op.drop_column('household_members', 'role')
    op.drop_column('household_members', 'user_id')
    op.drop_index(op.f('ix_household_invitations_household_id'), table_name='household_invitations')
    op.drop_table('household_invitations')
    op.drop_index(op.f('ix_auth_sessions_user_id'), table_name='auth_sessions')
    op.drop_table('auth_sessions')
    op.drop_table('users')
