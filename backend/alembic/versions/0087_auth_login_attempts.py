"""新增登录安全审计与滑窗防爆破表 auth_login_attempts。"""

from __future__ import annotations

from pathlib import Path

from alembic import op

revision = "0087_auth_login_attempts"
down_revision = "0086_article_ai_draft_jobs"
branch_labels = None
depends_on = None

SQL_DIR = Path(__file__).resolve().parents[1] / "sql"


def upgrade() -> None:
    op.execute((SQL_DIR / "0087_auth_login_attempts.sql").read_text(encoding="utf-8"))


def downgrade() -> None:
    op.execute(
        """
        DO $$
        BEGIN
            RAISE EXCEPTION 'downgrade 0087_auth_login_attempts is forbidden: '
                'append-only login security audit records must not be dropped'
                USING ERRCODE = '55000';
        END
        $$;
        """
    )
