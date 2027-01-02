"""保健品一人一罐：新增 `item_daily_use_people`，並在數量紀錄標明這一罐是替誰開的。

只新增資料表與可為空的欄位，既有的每日用量（大家吃同一罐）不變。
"""

from alembic import op
import sqlalchemy as sa

from app.models.user import GUID

revision = "0054"
down_revision = "0053"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "item_daily_use_people",
        sa.Column("id", GUID(), primary_key=True),
        sa.Column(
            "item_id", GUID(), sa.ForeignKey("item_daily_uses.item_id", ondelete="CASCADE"), nullable=False,
        ),
        sa.Column("position", sa.Integer(), nullable=False),
        sa.Column("name", sa.String(40), nullable=False),
        sa.Column("per_day", sa.Numeric(8, 2), nullable=False),
        sa.Column("remaining", sa.Numeric(14, 2), nullable=False),
        sa.Column("empties", sa.Integer(), nullable=False),
        sa.CheckConstraint("per_day > 0", name="ck_item_daily_use_people_per_day_positive"),
        sa.CheckConstraint("remaining >= 0", name="ck_item_daily_use_people_remaining_nonneg"),
        sa.CheckConstraint("empties >= 0", name="ck_item_daily_use_people_empties_nonneg"),
    )
    op.create_index("ix_item_daily_use_people_item_id", "item_daily_use_people", ["item_id"])
    op.add_column("quantity_logs", sa.Column("daily_use_person_id", GUID(), nullable=True))


def downgrade() -> None:
    op.drop_column("quantity_logs", "daily_use_person_id")
    op.drop_index("ix_item_daily_use_people_item_id", table_name="item_daily_use_people")
    op.drop_table("item_daily_use_people")
