"""Record the capture time for future online and offline stocktakes."""

import sqlalchemy as sa
from alembic import op

revision = "0046"
down_revision = "0045"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("stocktake_items") as batch:
        batch.add_column(sa.Column("counted_at", sa.DateTime(timezone=True)))
        batch.add_column(sa.Column("count_source", sa.String(12)))
        batch.create_check_constraint(
            "ck_stocktake_items_count_time",
            "(count_source IS NULL AND counted_at IS NULL) OR "
            "(count_source IS NOT NULL AND count_source = 'recorded' AND counted_at IS NULL) OR "
            "(count_source IS NOT NULL AND count_source IN ('online', 'offline') AND counted_at IS NOT NULL)",
        )


def downgrade() -> None:
    with op.batch_alter_table("stocktake_items") as batch:
        batch.drop_constraint("ck_stocktake_items_count_time", type_="check")
        batch.drop_column("count_source")
        batch.drop_column("counted_at")
