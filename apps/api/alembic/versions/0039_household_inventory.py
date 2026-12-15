"""Add household sharing controls and collaborative counts.

Revision ID: 0039
Revises: 0038
"""

import sqlalchemy as sa
from alembic import op

from app.models.user import GUID

revision = "0039"
down_revision = "0038"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("groups", sa.Column("invitation_viewer_hours", sa.Integer()))
    op.add_column("group_members", sa.Column("expires_at", sa.DateTime(timezone=True)))
    for field in ("hide_cost", "hide_notes"):
        op.add_column("items", sa.Column(field, sa.Boolean(), nullable=False, server_default=sa.false()))
    with op.batch_alter_table("stocktakes") as batch:
        batch.add_column(sa.Column("household_id", GUID()))
        batch.add_column(sa.Column("assignments", sa.JSON(), nullable=False, server_default=sa.text("'{}'")))
        batch.create_index("ix_stocktakes_household_id", ["household_id"])
        batch.create_foreign_key("fk_stocktakes_household", "groups", ["household_id"], ["id"], ondelete="CASCADE")
    with op.batch_alter_table("stocktake_items") as batch:
        batch.add_column(sa.Column("counted_by_id", GUID()))
        batch.create_foreign_key("fk_stocktake_items_counted_by", "users", ["counted_by_id"], ["id"], ondelete="SET NULL")


def downgrade() -> None:
    with op.batch_alter_table("stocktake_items") as batch:
        batch.drop_constraint("fk_stocktake_items_counted_by", type_="foreignkey")
        batch.drop_column("counted_by_id")
    with op.batch_alter_table("stocktakes") as batch:
        batch.drop_constraint("fk_stocktakes_household", type_="foreignkey")
        batch.drop_index("ix_stocktakes_household_id")
        batch.drop_column("assignments")
        batch.drop_column("household_id")
    op.drop_column("group_members", "expires_at")
    op.drop_column("groups", "invitation_viewer_hours")
    for field in ("hide_notes", "hide_cost"):
        op.drop_column("items", field)
