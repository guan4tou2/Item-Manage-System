"""Add household inventory adjustments and replenishment settings."""

import sqlalchemy as sa
from alembic import op

from app.models.favorite_audit_token import JSONType
from app.models.user import GUID

revision = "0036"
down_revision = "0035"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("items") as batch:
        batch.add_column(sa.Column("unit", sa.String(32), server_default="", nullable=False))
        batch.add_column(sa.Column("pack_size", sa.Integer(), server_default="1", nullable=False))
        batch.add_column(sa.Column("target_quantity", sa.Integer()))
        batch.create_check_constraint("ck_items_pack_size_positive", "pack_size >= 1")
        batch.create_check_constraint("ck_items_target_quantity_nonneg", "target_quantity >= 0")
    op.create_table(
        "inventory_movements",
        sa.Column("id", GUID(), primary_key=True),
        sa.Column("item_id", GUID(), sa.ForeignKey("items.id", ondelete="CASCADE"), nullable=False),
        sa.Column("actor_id", GUID(), sa.ForeignKey("users.id", ondelete="SET NULL")),
        sa.Column("household_id", GUID(), sa.ForeignKey("groups.id", ondelete="SET NULL")),
        sa.Column("request_id", GUID()),
        sa.Column("request_payload", JSONType),
        sa.Column("reason", sa.String(32), nullable=False),
        sa.Column("delta", sa.Integer(), nullable=False),
        sa.Column("quantity", sa.Integer(), nullable=False),
        sa.Column("tracked", sa.Boolean(), nullable=False),
        sa.Column("batches", JSONType, nullable=False),
        sa.Column("reversed_at", sa.DateTime(timezone=True)),
        sa.Column("reversal_of", GUID(), unique=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint("item_id", "actor_id", "request_id"),
    )
    for column in ("item_id", "household_id", "created_at"):
        op.create_index(f"ix_inventory_movements_{column}", "inventory_movements", [column])


def downgrade() -> None:
    op.drop_table("inventory_movements")
    with op.batch_alter_table("items") as batch:
        batch.drop_constraint("ck_items_target_quantity_nonneg", type_="check")
        batch.drop_constraint("ck_items_pack_size_positive", type_="check")
        batch.drop_column("target_quantity")
        batch.drop_column("pack_size")
        batch.drop_column("unit")
