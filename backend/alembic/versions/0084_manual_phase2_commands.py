"""P1：新增人工提交阶段 2 持久化命令表 geo_manual_phase2_commands。"""

from pathlib import Path

from alembic import op

revision = "0084_manual_phase2_commands"
down_revision = "0083_report_snapshots"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '5s'")
    sql_path = Path(__file__).resolve().parents[1] / "sql" / "0084_manual_phase2_commands.sql"
    op.execute(sql_path.read_text(encoding="utf-8"))


def downgrade() -> None:
    op.execute(
        """
        DO $$
        BEGIN
            RAISE EXCEPTION 'downgrade 0084_manual_phase2_commands is forbidden (manual phase-2 audit history)'
                USING ERRCODE = '55000';
        END $$;
        """
    )
