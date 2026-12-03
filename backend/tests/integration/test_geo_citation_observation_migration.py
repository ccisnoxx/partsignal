"""0069 -> 0070 无回填迁移、旧草稿保持原样、元数据及不可丢失降级。"""

import importlib.util
import json
from uuid import uuid4

import psycopg
import pytest
from alembic.autogenerate import compare_metadata
from alembic.migration import MigrationContext
from alembic.operations import Operations
from sqlalchemy import create_engine, text
from sqlalchemy.exc import DBAPIError

from app.db import Base
from app.schemas.geo_answers import GeoRawPayloadSummary
from tests.integration.geo_answers_support import (
    AnswerDatabase,
    collect,
    file_record,
    new_run,
    plan_database,
    run_database,
    snapshot,
)
from tests.integration.test_migrations import (
    alembic_head_revision,
    assert_preserved_rows,
    run_alembic,
)

__all__ = ["plan_database", "run_database"]
pytestmark = pytest.mark.integration


def test_upgrade_preserves_existing_answer_and_draft_without_inference(run_database):
    db_runs = run_database
    run_alembic(db_runs.plan.env, db_runs.plan.backend_dir, "0069_geo_manual_cancellation")
    value = AnswerDatabase(db_runs, uuid4())
    draft_payload = {
        "answer_text": "旧草稿，不推断引用",
        "answer_format": "TEXT",
        "source_product": None,
        "source_model": None,
        "source_version": None,
        "web_search_observed": None,
        "raw_payload_summary": GeoRawPayloadSummary().model_dump(),
        "raw_payload_file_id": None,
        "screenshot_file_id": None,
        "citations": [],
        "collected_at": None,
    }
    with psycopg.connect(value.url) as conn:
        run_id = new_run(conn, value)
        draft_run_id = new_run(conn, value)
        screenshot_id = file_record(conn, value)
        snapshot(conn, value, run_id, screenshot_file_id=screenshot_id)
        collect(conn, run_id)
        conn.execute(
            """INSERT INTO geo_manual_drafts
            (run_id, draft_revision, draft, screenshot_file_id, raw_payload_file_id, updated_by)
            VALUES (%s, 1, %s::jsonb, NULL, NULL, %s)""",
            (draft_run_id, json.dumps(draft_payload), db_runs.plan.actor),
        )
        conn.commit()
        before = conn.execute(
            "SELECT to_jsonb(a) FROM geo_answer_snapshots a WHERE run_id=%s", (run_id,)
        ).fetchone()[0]
        draft_before = conn.execute(
            "SELECT to_jsonb(d) FROM geo_manual_drafts d WHERE run_id=%s", (draft_run_id,)
        ).fetchone()[0]

    run_alembic(db_runs.plan.env, db_runs.plan.backend_dir, "head")
    engine = create_engine(value.url.replace("postgresql://", "postgresql+psycopg://", 1))
    try:
        with engine.connect() as db:
            after = db.scalar(
                text("SELECT to_jsonb(a) FROM geo_answer_snapshots a WHERE run_id=:id"),
                {"id": run_id},
            )
            assert after.pop("citation_observation") is None
            assert_preserved_rows(after, before)
            draft_after = db.scalar(
                text("SELECT to_jsonb(d) FROM geo_manual_drafts d WHERE run_id=:id"),
                {"id": draft_run_id},
            )
            assert_preserved_rows(draft_after, draft_before)
            assert "citation_observation" not in draft_before["draft"]
            context = MigrationContext.configure(
                db,
                opts={
                    "compare_type": True,
                    "compare_server_default": True,
                    "include_object": lambda obj, name, kind, reflected, compared: (
                        obj.name == "geo_answer_snapshots"
                        if kind == "table"
                        else obj.table.name == "geo_answer_snapshots"
                    ),
                },
            )
            assert compare_metadata(context, Base.metadata) == []
            db.rollback()
            path = db_runs.plan.backend_dir / "alembic/versions/0070_geo_citation_observation.py"
            spec = importlib.util.spec_from_file_location("man02_migration", path)
            module = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(module)
            with (
                pytest.raises(DBAPIError) as caught,
                db.begin(),
                Operations.context(context),
            ):
                module.downgrade()
            assert caught.value.orig.sqlstate == "55000"
            assert (
                db.scalar(text("SELECT version_num FROM alembic_version"))
                == alembic_head_revision()
            )
    finally:
        engine.dispose()
