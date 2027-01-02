"""記錄借出逾期與快用完的提醒日期，避免每天重複通知。只新增可為空的欄位。"""

from alembic import op
import sqlalchemy as sa

revision = "0053"
down_revision = "0052"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("item_loans", sa.Column("overdue_notified_on", sa.Date(), nullable=True))
    op.add_column("item_daily_uses", sa.Column("notified_on", sa.Date(), nullable=True))


def downgrade() -> None:
    op.drop_column("item_daily_uses", "notified_on")
    op.drop_column("item_loans", "overdue_notified_on")
