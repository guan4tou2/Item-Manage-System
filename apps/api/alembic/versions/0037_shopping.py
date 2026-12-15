"""Add shopping entries and their purchase history.

Revision ID: 0037
Revises: 0036
"""

import sqlalchemy as sa
from alembic import op

from app.models.user import GUID

revision = "0037"
down_revision = "0036"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "shopping_entries",
        sa.Column("id", GUID(), primary_key=True),
        sa.Column("item_id", GUID(), sa.ForeignKey("items.id", ondelete="SET NULL")),
        sa.Column("owner_id", GUID(), sa.ForeignKey("users.id", ondelete="CASCADE")),
        sa.Column("household_id", GUID(), sa.ForeignKey("groups.id", ondelete="CASCADE")),
        sa.Column("item_name", sa.String(200), nullable=False),
        sa.Column("unit", sa.String(32), nullable=False),
        sa.Column("requested_quantity", sa.Integer(), nullable=False),
        sa.Column("received_quantity", sa.Integer(), nullable=False),
        sa.Column("pending_quantity", sa.Integer()),
        sa.Column("pending_expiry_date", sa.Date()),
        sa.Column("status", sa.String(16), nullable=False),
        sa.Column("assignee_id", GUID(), sa.ForeignKey("users.id", ondelete="SET NULL")),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint("(owner_id IS NULL) <> (household_id IS NULL)", name="ck_shopping_scope"),
        sa.CheckConstraint(
            "requested_quantity > 0 AND received_quantity >= 0 AND received_quantity <= requested_quantity",
            name="ck_shopping_quantities",
        ),
        sa.CheckConstraint(
            "status IN ('open', 'claimed', 'shopping', 'deferred', 'purchased', 'partial', 'received', 'cancelled')",
            name="ck_shopping_status",
        ),
    )
    for field in ("item_id", "owner_id", "household_id"):
        op.create_index(f"ix_shopping_entries_{field}", "shopping_entries", [field])
    for scope, field in (("personal", "owner_id"), ("household", "household_id")):
        active = sa.text(f"status NOT IN ('received', 'cancelled') AND {field} IS NOT NULL")
        op.create_index(
            f"uq_shopping_active_{scope}_item", "shopping_entries", ["item_id", field], unique=True,
            postgresql_where=active, sqlite_where=active,
        )
    op.create_table(
        "shopping_events",
        sa.Column("id", GUID(), primary_key=True),
        sa.Column("entry_id", GUID(), sa.ForeignKey("shopping_entries.id", ondelete="CASCADE"), nullable=False),
        sa.Column("request_id", GUID(), nullable=False),
        sa.Column("actor_id", GUID(), sa.ForeignKey("users.id", ondelete="SET NULL")),
        sa.Column("actor_name", sa.String(64), nullable=False),
        sa.Column("action", sa.String(20), nullable=False),
        sa.Column("signature", sa.String(64), nullable=False),
        sa.Column("quantity", sa.Integer()),
        sa.Column("expiry_date", sa.Date()),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint("entry_id", "request_id", name="uq_shopping_event_request"),
    )
    op.create_index("ix_shopping_events_entry_id", "shopping_events", ["entry_id"])


def downgrade() -> None:
    op.drop_table("shopping_events")
    op.drop_table("shopping_entries")
