"""轉移紀錄記下處理當下的物品名稱，之後改名不再顯示給對方。"""

from alembic import op
import sqlalchemy as sa

revision = "0057"
down_revision = "0056"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("item_transfers", sa.Column("item_name", sa.String(200), nullable=True))
    op.execute(
        "UPDATE item_transfers SET item_name = (SELECT name FROM items WHERE items.id = item_transfers.item_id) "
        "WHERE status <> 'pending'"
    )


def downgrade() -> None:
    op.drop_column("item_transfers", "item_name")
