"""Add item aliases, reversible consolidation, and precise stock measures."""

import sqlalchemy as sa
from alembic import op

from app.models.user import GUID

revision = "0043"
down_revision = "0042"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("items") as batch:
        batch.add_column(sa.Column("merged_into_id", GUID()))
        batch.add_column(sa.Column("measure_label", sa.String(32)))
        batch.add_column(sa.Column("measure_factor", sa.Integer()))
        batch.create_foreign_key("fk_item_merged_into", "items", ["merged_into_id"], ["id"], ondelete="SET NULL")
        batch.create_index("ix_items_merged_into_id", ["merged_into_id"])
        batch.create_check_constraint(
            "ck_items_measure_pair",
            "(measure_label IS NULL AND measure_factor IS NULL) OR "
            "(measure_label IS NOT NULL AND measure_factor IS NOT NULL AND measure_factor > 0)",
        )
    op.create_table(
        "item_aliases",
        sa.Column("id", GUID(), primary_key=True),
        sa.Column("item_id", GUID(), sa.ForeignKey("items.id", ondelete="CASCADE"), nullable=False),
        sa.Column("name", sa.String(120), nullable=False),
        sa.Column("name_key", sa.String(240), nullable=False),
        sa.UniqueConstraint("item_id", "name_key"),
    )
    op.create_index("ix_item_aliases_item_id", "item_aliases", ["item_id"])
    op.create_table(
        "item_merges",
        sa.Column("id", GUID(), primary_key=True),
        sa.Column("source_id", GUID(), sa.ForeignKey("items.id", ondelete="CASCADE"), nullable=False),
        sa.Column("target_id", GUID(), sa.ForeignKey("items.id", ondelete="CASCADE"), nullable=False),
        sa.Column("quantity", sa.Integer(), nullable=False),
        sa.Column("target_version", sa.DateTime(timezone=True), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("reversed_at", sa.DateTime(timezone=True)),
    )
    op.create_index("ix_item_merges_target_id", "item_merges", ["target_id"])


def downgrade() -> None:
    op.drop_table("item_merges")
    op.drop_table("item_aliases")
    with op.batch_alter_table("items") as batch:
        batch.drop_constraint("ck_items_measure_pair", type_="check")
        batch.drop_index("ix_items_merged_into_id")
        batch.drop_constraint("fk_item_merged_into", type_="foreignkey")
        batch.drop_column("measure_factor")
        batch.drop_column("measure_label")
        batch.drop_column("merged_into_id")
