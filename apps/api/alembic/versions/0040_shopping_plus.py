"""Extend family shopping with purchases, returns and budgets."""

from alembic import op
import sqlalchemy as sa

from app.models.user import GUID

revision = "0040"
down_revision = "0039"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("shopping_entries") as table:
        table.add_column(sa.Column("pending_price", sa.Numeric(12, 2)))
        table.add_column(sa.Column("pending_currency", sa.String(3)))
        table.add_column(sa.Column("pending_draft_id", GUID()))
        table.add_column(sa.Column("store", sa.String(100)))
        table.add_column(sa.Column("pack_size", sa.Integer()))
        table.add_column(sa.Column("unlisted", sa.Boolean(), nullable=False, server_default=sa.false()))
        table.add_column(sa.Column("out_of_stock", sa.Boolean(), nullable=False, server_default=sa.false()))
        table.create_foreign_key("fk_shopping_pending_draft", "ai_draft_items", ["pending_draft_id"], ["id"], ondelete="SET NULL")
        table.create_unique_constraint("uq_shopping_pending_draft", ["pending_draft_id"])
    op.execute("UPDATE shopping_entries SET pack_size = (SELECT items.pack_size FROM items WHERE items.id = shopping_entries.item_id)")
    with op.batch_alter_table("shopping_events") as table:
        table.add_column(sa.Column("amount", sa.Numeric(12, 2)))
        table.add_column(sa.Column("currency", sa.String(3)))
        table.add_column(sa.Column("store", sa.String(100)))
        table.add_column(sa.Column("note", sa.String(200)))
        table.add_column(sa.Column("unit", sa.String(32)))
        table.add_column(sa.Column("related_event_id", GUID()))
        table.add_column(sa.Column("movement_id", GUID()))
        table.add_column(sa.Column("receipt_id", GUID()))
        table.create_foreign_key("fk_shopping_event_movement", "inventory_movements", ["movement_id"], ["id"], ondelete="SET NULL")
        table.create_index("ix_shopping_events_related_event_id", ["related_event_id"])
    op.create_table(
        "shopping_budgets",
        sa.Column("id", GUID(), primary_key=True),
        sa.Column("owner_id", GUID(), sa.ForeignKey("users.id", ondelete="CASCADE")),
        sa.Column("household_id", GUID(), sa.ForeignKey("groups.id", ondelete="CASCADE")),
        sa.Column("scope_key", GUID(), nullable=False),
        sa.Column("month", sa.Date(), nullable=False),
        sa.Column("currency", sa.String(3), nullable=False),
        sa.Column("amount", sa.Numeric(12, 2), nullable=False),
        sa.CheckConstraint("(owner_id IS NULL) <> (household_id IS NULL)", name="ck_shopping_budget_scope"),
        sa.CheckConstraint("amount >= 0", name="ck_shopping_budget_amount"),
        sa.UniqueConstraint("scope_key", "month", "currency", name="uq_shopping_budget_scope_month_currency"),
    )


def downgrade() -> None:
    op.drop_table("shopping_budgets")
    with op.batch_alter_table("shopping_events") as table:
        table.drop_index("ix_shopping_events_related_event_id")
        table.drop_constraint("fk_shopping_event_movement", type_="foreignkey")
        for column in ("amount", "currency", "store", "note", "unit", "related_event_id", "movement_id", "receipt_id"):
            table.drop_column(column)
    with op.batch_alter_table("shopping_entries") as table:
        table.drop_constraint("uq_shopping_pending_draft", type_="unique")
        table.drop_constraint("fk_shopping_pending_draft", type_="foreignkey")
        for column in ("pending_price", "pending_currency", "pending_draft_id", "store", "pack_size", "unlisted", "out_of_stock"):
            table.drop_column(column)
