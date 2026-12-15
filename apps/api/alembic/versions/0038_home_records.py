"""Item reminders and return tracking."""
import sqlalchemy as sa
from alembic import op

from app.models.user import GUID

revision = "0038"
down_revision = "0037"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "home_records",
        sa.Column("id", GUID(), primary_key=True),
        sa.Column("item_id", GUID(), sa.ForeignKey("items.id", ondelete="CASCADE"), nullable=False),
        sa.Column("kind", sa.String(20), nullable=False),
        sa.Column("note", sa.String(240), nullable=False),
        sa.Column("opened_on", sa.Date()),
        sa.Column("due_on", sa.Date(), nullable=False),
        sa.Column("interval_days", sa.Integer()),
        sa.Column("notified_on", sa.Date()),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("completed_at", sa.DateTime(timezone=True)),
    )
    for field in ("item_id", "due_on"):
        op.create_index(f"ix_home_records_{field}", "home_records", [field])


def downgrade() -> None:
    op.drop_table("home_records")
