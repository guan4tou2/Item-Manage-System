"""Add household settlements and personal notification schedules."""

from alembic import op
import sqlalchemy as sa

from app.models.user import GUID

revision = "0045"
down_revision = "0044"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "household_advances",
        sa.Column("id", GUID(), primary_key=True),
        sa.Column("household_id", GUID(), sa.ForeignKey("groups.id", ondelete="CASCADE"), nullable=False),
        sa.Column("receipt_id", GUID(), sa.ForeignKey("shopping_events.id", ondelete="CASCADE"), nullable=False, unique=True),
        sa.Column("payer_id", GUID(), sa.ForeignKey("users.id", ondelete="SET NULL")),
        sa.Column("payer_name", sa.String(64), nullable=False),
        sa.Column("creator_id", GUID(), sa.ForeignKey("users.id", ondelete="SET NULL")),
        sa.Column("request_id", GUID(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_household_advances_household_id", "household_advances", ["household_id"])
    op.create_table(
        "household_shares",
        sa.Column("id", GUID(), primary_key=True),
        sa.Column("advance_id", GUID(), sa.ForeignKey("household_advances.id", ondelete="CASCADE"), nullable=False),
        sa.Column("member_id", GUID(), sa.ForeignKey("users.id", ondelete="SET NULL")),
        sa.Column("member_name", sa.String(64), nullable=False),
        sa.Column("is_payer", sa.Boolean(), nullable=False),
        sa.Column("amount", sa.Numeric(12, 2), nullable=False),
        sa.CheckConstraint("amount > 0", name="ck_household_share_positive"),
        sa.UniqueConstraint("advance_id", "member_id", name="uq_household_share_member"),
    )
    op.create_index("ix_household_shares_advance_id", "household_shares", ["advance_id"])
    op.create_table(
        "household_payments",
        sa.Column("id", GUID(), primary_key=True),
        sa.Column("share_id", GUID(), sa.ForeignKey("household_shares.id", ondelete="CASCADE"), nullable=False),
        sa.Column("actor_id", GUID(), sa.ForeignKey("users.id", ondelete="SET NULL")),
        sa.Column("actor_name", sa.String(64), nullable=False),
        sa.Column("request_id", GUID(), nullable=False),
        sa.Column("amount", sa.Numeric(12, 2), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint("amount <> 0", name="ck_household_payment_nonzero"),
        sa.UniqueConstraint("share_id", "request_id", name="uq_household_payment_request"),
    )
    op.create_index("ix_household_payments_share_id", "household_payments", ["share_id"])
    op.create_table(
        "notification_schedules",
        sa.Column("user_id", GUID(), sa.ForeignKey("users.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("timezone", sa.String(64), nullable=False),
        sa.Column("quiet_start", sa.Integer()),
        sa.Column("quiet_end", sa.Integer()),
        sa.Column("digest_time", sa.Integer()),
        sa.Column("digest_channel", sa.String(16), nullable=False),
        sa.Column("last_digest_on", sa.Date()),
        sa.Column("enabled_at", sa.DateTime(timezone=True), nullable=False),
    )


def downgrade() -> None:
    for table in ("notification_schedules", "household_payments", "household_shares", "household_advances"):
        op.drop_table(table)
