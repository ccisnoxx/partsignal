"""P1：补齐人工阶段 2 命令 SUPERSEDED 约束、终态触发器与历史回填幂等对账。"""

from pathlib import Path

from alembic import op

revision = "0085_manual_phase2_reconcile"
down_revision = "0084_manual_phase2_commands"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '5s'")
    sql_path = Path(__file__).resolve().parents[1] / "sql" / "0085_manual_phase2_reconcile.sql"
    op.execute(sql_path.read_text(encoding="utf-8"))


def downgrade() -> None:
    op.execute(
        """
        DO $$
        BEGIN
            RAISE EXCEPTION 'downgrade 0085_manual_phase2_reconcile is forbidden (manual phase-2 terminal reconciliation)'
                USING ERRCODE = '55000';
        END $$;
        """
    )
