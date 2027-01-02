"""每日用量：新增 `item_daily_uses`，用來粗估什麼時候用完。

每件物品至多一列。只新增資料表，既有資料不變。
"""

from alembic import op
import sqlalchemy as sa

from app.models.user import GUID

revision = "0052"
down_revision = "0051"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "item_daily_uses",
        sa.Column("item_id", GUID(), sa.ForeignKey("items.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("per_day", sa.Numeric(8, 2), nullable=False),
        sa.Column("dose_unit", sa.String(32), nullable=False),
        sa.Column("unit_amount", sa.Integer(), nullable=False),
        sa.Column("remaining", sa.Numeric(14, 2), nullable=False),
        sa.Column("counted_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint("per_day > 0", name="ck_item_daily_uses_per_day_positive"),
        sa.CheckConstraint("unit_amount >= 1", name="ck_item_daily_uses_unit_amount_positive"),
        sa.CheckConstraint("remaining >= 0", name="ck_item_daily_uses_remaining_nonneg"),
    )


def downgrade() -> None:
    op.drop_table("item_daily_uses")
