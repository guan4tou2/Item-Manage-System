"""Appliance records and lending multiple units."""
import sqlalchemy as sa
from alembic import op

from app.models.favorite_audit_token import JSONType
from app.models.user import GUID

revision = "0042"
down_revision = "0041"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.drop_index("uq_item_loans_one_active", table_name="item_loans")
    op.add_column("item_loans", sa.Column("quantity", sa.Integer, nullable=False, server_default="1"))
    op.add_column("item_loans", sa.Column("returned_quantity", sa.Integer, nullable=False, server_default="0"))
    op.execute("UPDATE item_loans SET returned_quantity=1 WHERE returned_at IS NOT NULL")
    op.create_table(
        "asset_files",
        sa.Column("item_id", GUID(), sa.ForeignKey("items.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("owner_id", GUID(), sa.ForeignKey("users.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("data", JSONType, nullable=False),
        sa.Column("version", sa.Integer, nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
    )


def downgrade() -> None:
    conn = op.get_bind()
    if conn.scalar(sa.text("SELECT count(*) FROM item_loans WHERE quantity > 1")) or conn.scalar(sa.text(
        "SELECT count(*) FROM (SELECT item_id FROM item_loans WHERE returned_at IS NULL "
        "GROUP BY item_id HAVING count(*) > 1) AS outstanding"
    )):
        raise RuntimeError("Multiple-unit loans cannot be represented in revision 0041")
    op.drop_table("asset_files")
    op.drop_column("item_loans", "returned_quantity")
    op.drop_column("item_loans", "quantity")
    active = sa.text("returned_at IS NULL")
    op.create_index("uq_item_loans_one_active", "item_loans", ["item_id"], unique=True,
                    sqlite_where=active, postgresql_where=active)
