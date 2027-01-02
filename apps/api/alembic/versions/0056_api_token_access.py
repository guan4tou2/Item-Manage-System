"""存取權杖加上 `access`：AI 助理的權杖只能用在 `/api/assistant/mcp`。既有權杖維持完整權限。"""

from alembic import op
import sqlalchemy as sa

revision = "0056"
down_revision = "0055"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "api_tokens", sa.Column("access", sa.String(20), nullable=False, server_default="full")
    )
    op.add_column("api_tokens", sa.Column("session_version", sa.Integer(), nullable=True))


def downgrade() -> None:
    # 舊版不認得 access：留著的話，AI 助理的權杖會變成整個帳號的權限。
    op.execute("DELETE FROM api_tokens WHERE access <> 'full'")
    op.drop_column("api_tokens", "session_version")
    op.drop_column("api_tokens", "access")
