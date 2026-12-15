"""Persist dashboard return-summary state per account."""

from alembic import op
import sqlalchemy as sa

from app.models.user import GUID

revision = "0047"
down_revision = "0046"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "welcome_states",
        sa.Column("user_id", GUID(), sa.ForeignKey("users.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("last_seen_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("first_dashboard_at", sa.DateTime(timezone=True)),
        sa.Column("pending_since", sa.DateTime(timezone=True)),
        sa.Column("pending_until", sa.DateTime(timezone=True)),
    )


def downgrade() -> None:
    op.drop_table("welcome_states")
