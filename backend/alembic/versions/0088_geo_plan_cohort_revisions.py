"""新增 GEO 监测计划核心队列不可变版本表 geo_monitoring_plan_revisions。"""

from __future__ import annotations

from pathlib import Path

from alembic import op

revision = "0088_geo_plan_cohort_revisions"
down_revision = "0087_auth_login_attempts"
branch_labels = None
depends_on = None

SQL_DIR = Path(__file__).resolve().parents[1] / "sql"


def upgrade() -> None:
    op.execute((SQL_DIR / "0088_geo_plan_cohort_revisions.sql").read_text(encoding="utf-8"))


def downgrade() -> None:
    op.execute(
        """
        DO $$
        BEGIN
            RAISE EXCEPTION 'downgrade 0088_geo_plan_cohort_revisions is forbidden: '
                'append-only historical core cohort revisions must not be dropped'
                USING ERRCODE = '55000';
        END
        $$;
        """
    )
