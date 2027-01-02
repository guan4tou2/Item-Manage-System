"""票券（折價券、禮券、會員卡）：新增 `vouchers`。只新增資料表，既有資料不變。"""

from alembic import op
import sqlalchemy as sa

from app.models.user import GUID

revision = "0055"
down_revision = "0054"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "vouchers",
        sa.Column("id", GUID(), primary_key=True),
        sa.Column("owner_id", GUID(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("household_id", GUID(), sa.ForeignKey("groups.id", ondelete="SET NULL")),
        sa.Column("name", sa.String(100), nullable=False),
        sa.Column("store", sa.String(60)),
        sa.Column("codes", sa.JSON(), nullable=False),
        sa.Column("image_id", GUID(), sa.ForeignKey("images.id", ondelete="SET NULL")),
        sa.Column("note", sa.String(500)),
        sa.Column("expires_on", sa.Date()),
        sa.Column("remind_days", sa.Integer()),
        sa.Column("reminded_days", sa.Integer()),
        sa.Column("uses_total", sa.Integer()),
        sa.Column("uses_count", sa.Integer(), nullable=False),
        sa.Column("last_used_at", sa.DateTime(timezone=True)),
        sa.Column("last_used_by", GUID(), sa.ForeignKey("users.id", ondelete="SET NULL")),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint("uses_total IS NULL OR uses_total >= 1", name="ck_vouchers_uses_total_positive"),
        sa.CheckConstraint("uses_count >= 0", name="ck_vouchers_uses_count_nonneg"),
        sa.CheckConstraint("remind_days IS NULL OR remind_days >= 0", name="ck_vouchers_remind_days_nonneg"),
    )
    for column in ("owner_id", "household_id", "image_id", "expires_on"):
        op.create_index(f"ix_vouchers_{column}", "vouchers", [column])


def downgrade() -> None:
    op.drop_table("vouchers")
