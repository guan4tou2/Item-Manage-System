"""Track food openings, waste costs and household reminder assignments."""

import sqlalchemy as sa
from alembic import op

from app.models.favorite_audit_token import JSONType
from app.models.user import GUID

revision = "0041"
down_revision = "0040"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("home_records") as batch:
        batch.add_column(sa.Column("batch_id", GUID()))
        batch.add_column(sa.Column("opening_quantity", sa.Integer()))
        batch.add_column(sa.Column("remaining_quantity", sa.Integer()))
        batch.add_column(sa.Column("storage_zone", sa.String(12)))
        batch.add_column(sa.Column("assignee_id", GUID()))
        batch.add_column(sa.Column("created_by", GUID()))
        batch.add_column(sa.Column("last_user_id", GUID()))
        batch.add_column(sa.Column("completed_by", GUID()))
        batch.add_column(sa.Column("completion_note", sa.String(240)))
        batch.create_foreign_key("fk_home_record_batch", "item_batches", ["batch_id"], ["id"], ondelete="SET NULL")
        batch.create_index("ix_home_records_batch_id", ["batch_id"])
        for column in ("assignee_id", "created_by", "completed_by", "last_user_id"):
            batch.create_foreign_key(f"fk_home_record_{column}", "users", [column], ["id"], ondelete="SET NULL")
        batch.create_check_constraint(
            "ck_home_record_opening_quantity",
            "opening_quantity IS NULL OR (opening_quantity > 0 AND remaining_quantity IS NOT NULL AND remaining_quantity BETWEEN 0 AND opening_quantity)",
        )
    with op.batch_alter_table("inventory_movements") as batch:
        batch.add_column(sa.Column("openings", JSONType, server_default=sa.text("'{}'"), nullable=False))
        batch.add_column(sa.Column("waste_cost", sa.Numeric(24, 2)))


def downgrade() -> None:
    with op.batch_alter_table("inventory_movements") as batch:
        batch.drop_column("waste_cost")
        batch.drop_column("openings")
    with op.batch_alter_table("home_records") as batch:
        batch.drop_constraint("ck_home_record_opening_quantity", type_="check")
        batch.drop_index("ix_home_records_batch_id")
        for column in ("assignee_id", "created_by", "completed_by", "last_user_id", "batch"):
            batch.drop_constraint(f"fk_home_record_{column}", type_="foreignkey")
        for column in (
            "batch_id", "opening_quantity", "remaining_quantity", "storage_zone",
            "assignee_id", "created_by", "completed_by", "last_user_id", "completion_note",
        ):
            batch.drop_column(column)
