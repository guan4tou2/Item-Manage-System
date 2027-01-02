"""Household-shared locations and categories.

`household_id` 為 NULL 代表私人（升級後所有既有資料都維持私人，不會自動分享）。
整棵樹共用同一個 `owner_id` 與 `household_id`：分享由根節點決定並套用到子孫。
"""

from alembic import op
import sqlalchemy as sa

from app.models.user import GUID

revision = "0050"
down_revision = "0049"
branch_labels = None
depends_on = None

_TABLES = ("locations", "categories")


def upgrade() -> None:
    for table in _TABLES:
        with op.batch_alter_table(table) as batch:
            batch.add_column(sa.Column("household_id", GUID(), nullable=True))
            batch.create_index(f"ix_{table}_household_id", ["household_id"])
            batch.create_foreign_key(
                f"fk_{table}_household", "groups", ["household_id"], ["id"], ondelete="SET NULL",
            )


def downgrade() -> None:
    # 降版後分享關係消失，位置與分類回到各自擁有者的私人樹；資料列本身不會被刪除。
    for table in reversed(_TABLES):
        with op.batch_alter_table(table) as batch:
            batch.drop_constraint(f"fk_{table}_household", type_="foreignkey")
            batch.drop_index(f"ix_{table}_household_id")
            batch.drop_column("household_id")
