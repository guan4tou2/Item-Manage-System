"""Add household handoff tasks and expiring stock reservations.

Revision ID: 0044
Revises: 0043
"""

import sqlalchemy as sa
from alembic import op

from app.models.user import GUID

revision = "0044"
down_revision = "0043"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "handoffs",
        sa.Column("id", GUID(), primary_key=True),
        sa.Column("item_id", GUID(), sa.ForeignKey("items.id", ondelete="CASCADE"), nullable=False),
        sa.Column("item_owner_id", GUID(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("household_id", GUID(), sa.ForeignKey("groups.id", ondelete="CASCADE")),
        sa.Column("created_by", GUID(), sa.ForeignKey("users.id", ondelete="SET NULL")),
        sa.Column("assignee_id", GUID(), sa.ForeignKey("users.id", ondelete="SET NULL")),
        sa.Column("location_id", sa.Integer(), sa.ForeignKey("locations.id", ondelete="SET NULL")),
        sa.Column("kind", sa.String(16), nullable=False),
        sa.Column("status", sa.String(16), nullable=False),
        sa.Column("quantity", sa.Integer()),
        sa.Column("note", sa.String(240)),
        sa.Column("report_note", sa.String(240)),
        sa.Column("reported_by", GUID(), sa.ForeignKey("users.id", ondelete="SET NULL")),
        sa.Column("completed_by", GUID(), sa.ForeignKey("users.id", ondelete="SET NULL")),
        sa.Column("expires_at", sa.DateTime(timezone=True)),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint("kind IN ('reserve', 'find', 'return', 'child_return')", name="ck_handoffs_kind"),
        sa.CheckConstraint("status IN ('open', 'reported', 'completed', 'cancelled')", name="ck_handoffs_status"),
        sa.CheckConstraint(
            "(kind = 'reserve' AND quantity IS NOT NULL AND quantity > 0 AND expires_at IS NOT NULL) "
            "OR (kind <> 'reserve' AND quantity IS NULL AND expires_at IS NULL)",
            name="ck_handoffs_reservation_fields",
        ),
    )
    op.create_index("ix_handoffs_item_status", "handoffs", ["item_id", "status"])
    op.create_index("ix_handoffs_household_id", "handoffs", ["household_id"])
    op.create_index("ix_handoffs_updated_at", "handoffs", ["updated_at"])


def downgrade() -> None:
    op.drop_table("handoffs")
