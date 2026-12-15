"""Add opt-in household sharing to items.

Revision ID: 0035
Revises: 0034
"""

import sqlalchemy as sa
from alembic import op

from app.models.user import GUID

revision = "0035"
down_revision = "0034"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("groups") as batch:
        batch.add_column(sa.Column("invitation_digest", sa.String(64)))
        batch.add_column(sa.Column("invitation_expires_at", sa.DateTime(timezone=True)))
        batch.add_column(sa.Column("invitation_role", sa.String(16)))
        batch.create_unique_constraint("uq_groups_invitation_digest", ["invitation_digest"])
    with op.batch_alter_table("items") as batch:
        batch.add_column(sa.Column("household_id", GUID(), nullable=True))
        batch.create_foreign_key("fk_items_household", "groups", ["household_id"], ["id"], ondelete="SET NULL")
        batch.create_index("ix_items_household_id", ["household_id"])


def downgrade() -> None:
    with op.batch_alter_table("items") as batch:
        batch.drop_index("ix_items_household_id")
        batch.drop_constraint("fk_items_household", type_="foreignkey")
        batch.drop_column("household_id")
    with op.batch_alter_table("groups") as batch:
        batch.drop_constraint("uq_groups_invitation_digest", type_="unique")
        batch.drop_column("invitation_role")
        batch.drop_column("invitation_expires_at")
        batch.drop_column("invitation_digest")
