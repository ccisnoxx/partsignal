"""P1：新增轻量文章 AI 生稿持久化任务表 article_ai_draft_jobs 与按操作者作用域收紧快照幂等键。"""

from __future__ import annotations

from pathlib import Path

from alembic import op

revision = "0086_article_ai_draft_jobs"
down_revision = "0085_manual_phase2_reconcile"
branch_labels = None
depends_on = None

SQL_DIR = Path(__file__).resolve().parents[1] / "sql"


def upgrade() -> None:
    op.execute((SQL_DIR / "0086_article_ai_draft_jobs.sql").read_text(encoding="utf-8"))


def downgrade() -> None:
    op.execute(
        """
        DO $$
        BEGIN
            RAISE EXCEPTION 'downgrade 0086_article_ai_draft_jobs is forbidden: '
                'append-only article AI draft job history must not be dropped'
                USING ERRCODE = '55000';
        END
        $$;
        """
    )
