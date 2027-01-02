"""Root-name uniqueness per scope (private vs. shared with a household).

0050 前，一位擁有者的根位置／根分類名稱不得重複（`(owner_id, name) WHERE parent_id IS NULL`）。
樹可以與家庭共用之後，這條限制把擁有者的「私人」根名稱洩漏給家庭成員：成員把共用的根節點
改名成某個字，若擁有者剛好有同名的私人根節點就會被拒絕。改為各自的範圍內唯一：

- 私人的根：`(owner_id, name)`，只看 `household_id IS NULL`
- 共用的根：`(owner_id, household_id, name)`

兩條都比舊的寬鬆，既有資料一定滿足，不需要搬動或改名任何資料列。
"""

from alembic import op
import sqlalchemy as sa

revision = "0051"
down_revision = "0050"
branch_labels = None
depends_on = None

_TABLES = (("locations", 50), ("categories", 100))
_PRIVATE = "parent_id IS NULL AND household_id IS NULL"
_SHARED = "parent_id IS NULL AND household_id IS NOT NULL"
_ANY_ROOT = "parent_id IS NULL"


def _unique(name: str, table: str, columns: list[str], where: str) -> None:
    op.create_index(
        name, table, columns, unique=True,
        postgresql_where=sa.text(where), sqlite_where=sa.text(where),
    )


def upgrade() -> None:
    for table, _length in _TABLES:
        op.drop_index(f"uq_{table}_owner_root_name", table_name=table)
        _unique(f"uq_{table}_owner_root_name", table, ["owner_id", "name"], _PRIVATE)
        _unique(f"uq_{table}_shared_root_name", table, ["owner_id", "household_id", "name"], _SHARED)


def downgrade() -> None:
    # 舊限制不分私人／共用。同一位擁有者若已有同名的根節點（一個私人、一個共用，或共用給
    # 不同家庭），除了 id 最小的那個以外都在名稱後加上「 #id」，資料列與其下的樹都保留。
    for table, length in reversed(_TABLES):
        op.execute(sa.text(
            f"UPDATE {table} SET name = substr(name, 1, {length - 12}) || ' #' || CAST(id AS TEXT) "
            f"WHERE parent_id IS NULL AND EXISTS ("
            f"SELECT 1 FROM {table} AS p WHERE p.owner_id = {table}.owner_id "
            f"AND p.parent_id IS NULL AND p.name = {table}.name AND p.id < {table}.id)"
        ))
        op.drop_index(f"uq_{table}_shared_root_name", table_name=table)
        op.drop_index(f"uq_{table}_owner_root_name", table_name=table)
        _unique(f"uq_{table}_owner_root_name", table, ["owner_id", "name"], _ANY_ROOT)
