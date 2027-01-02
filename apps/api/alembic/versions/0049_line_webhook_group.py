"""LINE webhook: binding codes, group links and processed webhook events."""

from alembic import op
import sqlalchemy as sa

from app.models.user import GUID

revision = "0049"
down_revision = "0048"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "line_user_links",
        sa.Column("verified_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.create_table(
        "line_binding_codes",
        sa.Column("id", GUID(), primary_key=True),
        sa.Column("code_digest", sa.String(64), nullable=False),
        sa.Column("kind", sa.String(8), nullable=False),
        sa.Column(
            "user_id", GUID(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False
        ),
        sa.Column("group_id", GUID(), sa.ForeignKey("groups.id", ondelete="CASCADE")),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("used_at", sa.DateTime(timezone=True)),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint("code_digest", name="uq_line_binding_codes_digest"),
    )
    op.create_index("ix_line_binding_codes_user_id", "line_binding_codes", ["user_id"])
    op.create_index("ix_line_binding_codes_group_id", "line_binding_codes", ["group_id"])
    op.create_table(
        "line_group_links",
        sa.Column("id", GUID(), primary_key=True),
        sa.Column(
            "group_id", GUID(), sa.ForeignKey("groups.id", ondelete="CASCADE"), nullable=False
        ),
        sa.Column("line_group_id", sa.String(64), nullable=False),
        sa.Column("line_group_name", sa.String(200)),
        sa.Column("bound_by", GUID(), sa.ForeignKey("users.id", ondelete="SET NULL")),
        sa.Column("push_mode", sa.String(8), nullable=False, server_default="daily"),
        sa.Column("digest_time", sa.Integer(), nullable=False, server_default=sa.text("540")),
        sa.Column("last_digest_on", sa.Date()),
        sa.Column("last_push_status", sa.String(16)),
        sa.Column("last_pushed_at", sa.DateTime(timezone=True)),
        sa.Column("last_push_hash", sa.String(64)),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint("group_id", name="uq_line_group_links_group"),
        sa.UniqueConstraint("line_group_id", name="uq_line_group_links_line_group"),
    )
    op.create_table(
        "line_webhook_events",
        sa.Column("webhook_event_id", sa.String(64), primary_key=True),
        sa.Column("received_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index(
        "ix_line_webhook_events_received_at", "line_webhook_events", ["received_at"]
    )


def downgrade() -> None:
    op.drop_index("ix_line_webhook_events_received_at", table_name="line_webhook_events")
    op.drop_table("line_webhook_events")
    op.drop_table("line_group_links")
    op.drop_index("ix_line_binding_codes_group_id", table_name="line_binding_codes")
    op.drop_index("ix_line_binding_codes_user_id", table_name="line_binding_codes")
    op.drop_table("line_binding_codes")
    op.drop_column("line_user_links", "verified_at")
