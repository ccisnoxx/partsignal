"""0084 冻结原版 + 幂等 0085 迁移与 FileRecord 全库外键清理保护集成测试。"""

from __future__ import annotations

import hashlib
import os
import subprocess
import sys
import uuid
from datetime import UTC, datetime, timedelta
from pathlib import Path
from uuid import UUID

import psycopg
import pytest
from psycopg import sql
from sqlalchemy import create_engine, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, sessionmaker

from app.config import settings
from app.models.articles import Article, ArticlePublication, ArticleRevision
from app.models.geo_answers import GeoAnswerSnapshot
from app.models.geo_files import FileRecord
from app.models.geo_manual_collection import GeoManualSubmission
from app.models.geo_prompt_variants import GeoPromptVariant
from app.models.identity import User
from app.models.product_facts import Product
from app.schemas.articles import (
    ArticlePublicationCreateRequest,
    ArticlePublicationUpdateRequest,
    ProductMaterialAttachRequest,
)
from app.schemas.geo_answers import (
    GeoCitationObservation,
    GeoCitationObservationStatus,
    GeoRawPayloadSummary,
)
from app.schemas.geo_daily_checklist import GeoDirectManualObservationCreate
from app.schemas.geo_runs import GeoRunEntryKind
from app.security import hash_password
from app.services import (
    article_publications as pub_service,
)
from app.services import (
    file_records as file_service,
)
from app.services import (
    product_materials as material_service,
)
from app.services.geo_direct_observation import create_direct_manual_observation
from tests.integration.test_geo_manual_submit_phase2_recovery import _seed_manual_fixture
from tests.integration.test_geo_retention import LocalStorage
from tests.integration.test_identity_management import (
    _psycopg_url,
    _replace_database,
    temporary_database,
)

pytestmark = pytest.mark.integration
BACKEND_DIR = Path(__file__).resolve().parents[2]


def _empty_database_url() -> tuple[str, str, str]:
    source_url = os.getenv("PARTSIGNAL_TEST_DATABASE_URL")
    if source_url is None and os.getenv("APP_ENV") == "test":
        source_url = os.getenv("DATABASE_URL")
    if not source_url:
        pytest.skip("未设置 PostgreSQL 测试环境，不以 SQLite 替代事务与触发器语义")
    database_name = f"partsignal_gate_{uuid.uuid4().hex[:10]}"
    with psycopg.connect(_psycopg_url(source_url), autocommit=True) as admin:
        admin.execute(sql.SQL("CREATE DATABASE {}").format(sql.Identifier(database_name)))
    test_url = _replace_database(source_url, database_name)
    sa_url = test_url.replace("postgresql://", "postgresql+psycopg://", 1)
    return source_url, database_name, sa_url


def _drop_database(source_url: str, database_name: str) -> None:
    with psycopg.connect(_psycopg_url(source_url), autocommit=True) as admin:
        admin.execute(
            sql.SQL("DROP DATABASE {} WITH (FORCE)").format(sql.Identifier(database_name))
        )


def _run_alembic(database_url: str, *args: str) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        [sys.executable, "-m", "alembic", *args],
        cwd=BACKEND_DIR,
        env={**os.environ, "DATABASE_URL": database_url},
        capture_output=True,
        text=True,
        check=False,
    )


def test_0085_migration_upgrades_fresh_and_old_0084_databases_idempotently(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """验证 0001->head、旧版 0084->head 以及重复执行 0085 SQL 的约束、触发器与回填收敛。"""
    monkeypatch.setattr(settings, "geo_monitoring_enabled", True)
    with temporary_database() as fresh_url:
        dg = _run_alembic(fresh_url, "downgrade", "0084_manual_phase2_commands")
        assert dg.returncode != 0
        assert "is forbidden" in dg.stderr
        engine = create_engine(fresh_url)
        try:
            with engine.connect() as conn:
                ck_def = conn.execute(
                    text(
                        "SELECT pg_get_constraintdef(oid) FROM pg_constraint "
                        "WHERE conname = 'ck_geo_manual_phase2_commands_status'"
                    )
                ).scalar_one()
                assert "SUPERSEDED" in ck_def
                fn_src = conn.execute(
                    text(
                        "SELECT prosrc FROM pg_proc "
                        "WHERE proname = 'geo_guard_manual_phase2_command'"
                    )
                ).scalar_one()
                assert "SUPERSEDED" in fn_src
        finally:
            engine.dispose()

    source_url, db_name, sa_url = _empty_database_url()
    try:
        up83 = _run_alembic(sa_url, "upgrade", "0083_report_snapshots")
        assert up83.returncode == 0, up83.stderr

        engine = create_engine(sa_url)
        session_factory = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)
        try:
            ids = _seed_manual_fixture(session_factory)
            with session_factory() as db:
                engineer = db.get(User, UUID(ids["engineer_id"]))
                assert engineer is not None
                pv = GeoPromptVariant(
                    query_topic_id=UUID(ids["topic_id"]),
                    prompt_text="旧0084迁移测试问题",
                    mention_mode="UNBRANDED",
                    prompt_category="NATURAL_DEMAND",
                    language_code="zh-cn",
                    region_code="CN",
                    priority="CORE",
                    is_active=True,
                    revision=0,
                    created_by=engineer.id,
                )
                db.add(pv)
                db.commit()
                pv_id = pv.id

            with session_factory() as db:
                engineer = db.get(User, UUID(ids["engineer_id"]))
                assert engineer is not None
                created = create_direct_manual_observation(
                    db,
                    payload=GeoDirectManualObservationCreate(
                        entry_kind=GeoRunEntryKind.BACKFILL,
                        prompt_variant_id=pv_id,
                        collection_profile_id=UUID(ids["profile_id"]),
                        subject_ids=[UUID(ids["brand_id"])],
                        backfill_source="旧0084失败回填测试",
                    ),
                    actor=engineer,
                    request_id="req-mig-0083",
                )
                failed_run_id = created.run_id

            with session_factory() as db:
                base_ts = db.execute(
                    text("SELECT created_at FROM geo_observation_runs WHERE id = :id"),
                    {"id": failed_run_id},
                ).scalar_one()
                t0 = base_ts
                t1 = base_ts + timedelta(seconds=1)
                answer = GeoAnswerSnapshot(
                    run_id=failed_run_id,
                    prompt_text="旧0084迁移测试问题",
                    answer_text="旧0084失败人工回答文本",
                    answer_format="TEXT",
                    web_search_observed=False,
                    raw_payload_summary=GeoRawPayloadSummary().model_dump(mode="json"),
                    citation_count=0,
                    citation_observation=GeoCitationObservation(
                        status=GeoCitationObservationStatus.NONE,
                        missing_reason=None,
                    ).model_dump(mode="json"),
                    query_modified=False,
                    collected_at=t0,
                )
                db.add(answer)
                db.flush()
                db.execute(
                    text(
                        "UPDATE geo_observation_runs SET status='COLLECTED', started_at=:t0, "
                        "collected_at=:t0, revision=1 WHERE id=:id"
                    ),
                    {"id": failed_run_id, "t0": t0},
                )
                sub_hash = hashlib.sha256(f"legacy-{failed_run_id}".encode()).hexdigest()
                req_hash = hashlib.sha256(b"req").hexdigest()
                db.add(
                    GeoManualSubmission(
                        identity_hash=sub_hash,
                        request_hash=req_hash,
                        run_id=failed_run_id,
                        answer_snapshot_id=answer.id,
                        submitted_by=UUID(ids["engineer_id"]),
                        run_revision=1,
                        draft_revision=0,
                    )
                )
                db.flush()
                db.execute(
                    text(
                        "UPDATE geo_observation_runs SET status='FAILED', error_stage='ANALYSIS', "
                        "error_code='ANALYSIS_FAILED', error_summary='首次分析失败', "
                        "finished_at=:t1, revision=2 WHERE id=:id"
                    ),
                    {"id": failed_run_id, "t1": t1},
                )
                db.commit()

            up84 = _run_alembic(sa_url, "upgrade", "0084_manual_phase2_commands")
            assert up84.returncode == 0, up84.stderr
            with engine.connect() as conn:
                ck_84 = conn.execute(
                    text(
                        "SELECT pg_get_constraintdef(oid) FROM pg_constraint "
                        "WHERE conname = 'ck_geo_manual_phase2_commands_status'"
                    )
                ).scalar_one()
                assert "SUPERSEDED" not in ck_84
                st_84, err_84 = conn.execute(
                    text(
                        "SELECT phase2_status, last_error_code FROM geo_manual_phase2_commands "
                        "WHERE submission_identity_hash = :ih"
                    ),
                    {"ih": sub_hash},
                ).one()
                assert st_84 == "FAILED_RETRYABLE"
                assert err_84 == "LEGACY_MANUAL_RECOVERY"

            up85 = _run_alembic(sa_url, "upgrade", "0085_manual_phase2_reconcile")
            assert up85.returncode == 0, up85.stderr
            dg85 = _run_alembic(sa_url, "downgrade", "0084_manual_phase2_commands")
            assert dg85.returncode != 0
            assert "downgrade 0085_manual_phase2_reconcile is forbidden" in dg85.stderr
            up_head = _run_alembic(sa_url, "upgrade", "head")
            assert up_head.returncode == 0, up_head.stderr
            with engine.connect() as conn:
                ck_85 = conn.execute(
                    text(
                        "SELECT pg_get_constraintdef(oid) FROM pg_constraint "
                        "WHERE conname = 'ck_geo_manual_phase2_commands_status'"
                    )
                ).scalar_one()
                assert "SUPERSEDED" in ck_85
                st_85, err_85 = conn.execute(
                    text(
                        "SELECT phase2_status, last_error_code FROM geo_manual_phase2_commands "
                        "WHERE submission_identity_hash = :ih"
                    ),
                    {"ih": sub_hash},
                ).one()
                assert st_85 == "SUPERSEDED"
                assert err_85 == "LEGACY_TERMINAL_RUN"

            with engine.begin() as conn, pytest.raises(IntegrityError):
                conn.execute(
                    text(
                        "UPDATE geo_manual_phase2_commands SET phase2_status = 'PENDING' "
                        "WHERE submission_identity_hash = :ih"
                    ),
                    {"ih": sub_hash},
                )

            sql_0085 = (
                BACKEND_DIR / "alembic" / "sql" / "0085_manual_phase2_reconcile.sql"
            ).read_text(encoding="utf-8")
            with engine.begin() as conn:
                conn.execute(text(sql_0085))
                st_idem, err_idem = conn.execute(
                    text(
                        "SELECT phase2_status, last_error_code FROM geo_manual_phase2_commands "
                        "WHERE submission_identity_hash = :ih"
                    ),
                    {"ih": sub_hash},
                ).one()
                assert st_idem == "SUPERSEDED"
                assert err_idem == "LEGACY_TERMINAL_RUN"
        finally:
            engine.dispose()
    finally:
        _drop_database(source_url, db_name)


def test_file_cleanup_covers_all_pg_fks_and_protects_materials_and_pub_screenshots(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    """验证真实 PG 外键全覆盖、产品附件/发布截图不被误删、解绑调度与损坏引用扫描。"""
    with temporary_database() as database_url:
        engine = create_engine(database_url)
        session_factory = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)
        monkeypatch.setattr(file_service, "SessionLocal", session_factory)
        try:
            # 1) 真实 PG catalog 中全部指向 file_records.id 的外键必须都在 FILE_REFERENCES 中
            with engine.connect() as conn:
                pg_fks = {
                    (table_name, col_name)
                    for table_name, col_name in conn.execute(
                        text(
                            """
                            SELECT child.relname, att.attname
                            FROM pg_constraint con
                            JOIN pg_class child ON child.oid = con.conrelid
                            JOIN pg_class parent ON parent.oid = con.confrelid
                            JOIN pg_attribute att
                              ON att.attrelid = con.conrelid
                             AND att.attnum = ANY(con.conkey)
                            WHERE con.contype = 'f'
                              AND parent.relname = 'file_records'
                            """
                        )
                    ).all()
                }
            file_service.assert_file_references_complete()
            assert pg_fks == set(file_service.registered_file_reference_columns())

            now = datetime.now(UTC)
            old_time = now - timedelta(days=90)
            storage = LocalStorage(tmp_path)

            def _make_file(
                db: Session,
                *,
                uploader_id: UUID,
                category: str,
                content_type: str,
                name: str,
                cleanup_after: datetime | None = None,
            ) -> FileRecord:
                key = f"test/{category.lower()}/{uuid.uuid4().hex}-{name}"
                storage.put(key)
                rec = FileRecord(
                    uploader_id=uploader_id,
                    category=category,
                    access_level="INTERNAL",
                    object_key=key,
                    original_filename=name,
                    content_type=content_type,
                    size=128,
                    sha256="b" * 64,
                    status="VERIFIED",
                    upload_expires_at=old_time + timedelta(hours=1),
                    verified_at=old_time,
                    cleanup_after=cleanup_after,
                    created_at=old_time,
                )
                db.add(rec)
                db.flush()
                return rec

            with session_factory() as db:
                ops = User(
                    username="file_gate_ops",
                    display_name="文件守卫测试",
                    password_hash=hash_password("FileGatePass123!"),
                    account_type="ENGINEER",
                    is_active=True,
                    must_change_password=False,
                )
                db.add(ops)
                db.flush()
                prod = Product(
                    part_number="PS-FILE-01",
                    normalized_part_number="psfile01",
                    brand="PartSignal",
                    normalized_brand="partsignal",
                    category="运放",
                )
                db.add(prod)
                db.flush()
                art = Article(
                    product_id=prod.id,
                    title="文件清理保护文章",
                    summary="摘要",
                    body_markdown="# 正文",
                    target_keywords=[],
                    origin_type="HUMAN",
                    status="DRAFT",
                    current_revision=1,
                    revision=0,
                    owner_id=ops.id,
                    created_by=ops.id,
                    updated_by=ops.id,
                    created_at=now,
                    updated_at=now,
                )
                db.add(art)
                db.flush()
                db.add(
                    ArticleRevision(
                        article_id=art.id,
                        revision_no=1,
                        title=art.title,
                        summary=art.summary,
                        body_markdown=art.body_markdown,
                        content_hash="c" * 64,
                        change_summary="初始版本",
                        created_by=ops.id,
                        created_at=now,
                    )
                )
                mat_file = _make_file(
                    db,
                    uploader_id=ops.id,
                    category="PRODUCT_DATASHEET",
                    content_type="application/pdf",
                    name="datasheet.pdf",
                    cleanup_after=now - timedelta(days=1),
                )
                pub_shot_1 = _make_file(
                    db,
                    uploader_id=ops.id,
                    category="OPERATION_SCREENSHOT",
                    content_type="image/png",
                    name="shot1.png",
                    cleanup_after=now - timedelta(days=1),
                )
                pub_shot_2 = _make_file(
                    db,
                    uploader_id=ops.id,
                    category="OPERATION_SCREENSHOT",
                    content_type="image/png",
                    name="shot2.png",
                    cleanup_after=now - timedelta(days=1),
                )
                orphan_file = _make_file(
                    db,
                    uploader_id=ops.id,
                    category="OPERATION_SCREENSHOT",
                    content_type="image/png",
                    name="orphan.png",
                    cleanup_after=now - timedelta(days=1),
                )
                db.commit()
                ops_id, prod_id, art_id = ops.id, prod.id, art.id
                mat_id, mat_key = mat_file.id, mat_file.object_key
                shot1_id, shot1_key = pub_shot_1.id, pub_shot_1.object_key
                shot2_key = pub_shot_2.object_key
                orphan_id, orphan_key = orphan_file.id, orphan_file.object_key

            with session_factory() as db:
                ops_obj = db.get(User, ops_id)
                assert ops_obj is not None
                material_service.attach_product_material(
                    db,
                    product_id=prod_id,
                    payload=ProductMaterialAttachRequest(file_id=mat_id, display_label="手册"),
                    actor=ops_obj,
                    request_id="req-attach-mat",
                )
                pub_out = pub_service.create_article_publication(
                    db,
                    article_id=art_id,
                    payload=ArticlePublicationCreateRequest(
                        platform_name="知乎",
                        actual_title="知乎发布",
                        final_url="https://zhuanlan.zhihu.com/p/778899",
                        published_at=now,
                        screenshot_file_id=shot1_id,
                    ),
                    actor=ops_obj,
                    request_id="req-create-pub",
                )
                pub_id = pub_out.id

            with session_factory() as db:
                db.get(FileRecord, mat_id).cleanup_after = now - timedelta(hours=2)  # type: ignore[union-attr]
                db.get(FileRecord, shot1_id).cleanup_after = now - timedelta(hours=2)  # type: ignore[union-attr]
                db.commit()

            result = file_service.cleanup_file_records(
                now=now,
                storage=storage,
                batch_size=100,
                dry_run=False,
                raw_before=now,
                unreferenced_before=now,
            )
            assert result.deleted == 2
            assert storage.exists(mat_key)
            assert storage.exists(shot1_key)
            assert not storage.exists(orphan_key)
            assert not storage.exists(shot2_key)
            with session_factory() as db:
                assert db.get(FileRecord, mat_id).status == "VERIFIED"  # type: ignore[union-attr]
                assert db.get(FileRecord, shot1_id).status == "VERIFIED"  # type: ignore[union-attr]
                assert db.get(FileRecord, orphan_id).status == "DELETED"  # type: ignore[union-attr]
                assert file_service.find_referenced_deleted_files(db) == []

            with session_factory() as db:
                shot3 = _make_file(
                    db,
                    uploader_id=ops_id,
                    category="OPERATION_SCREENSHOT",
                    content_type="image/png",
                    name="shot3.png",
                    cleanup_after=now + timedelta(hours=1),
                )
                db.commit()
                shot3_id = shot3.id

            with session_factory() as db:
                ops_obj = db.get(User, ops_id)
                assert ops_obj is not None
                material_service.detach_product_material(
                    db,
                    product_id=prod_id,
                    file_id=mat_id,
                    actor=ops_obj,
                    request_id="req-detach-mat",
                )
                pub_service.update_article_publication(
                    db,
                    publication_id=pub_id,
                    payload=ArticlePublicationUpdateRequest(
                        expected_revision=0,
                        screenshot_file_id=shot3_id,
                    ),
                    actor=ops_obj,
                    request_id="req-replace-shot",
                )

            with session_factory() as db:
                assert db.get(FileRecord, mat_id).cleanup_after is not None  # type: ignore[union-attr]
                assert db.get(FileRecord, shot1_id).cleanup_after is not None  # type: ignore[union-attr]
                assert db.get(FileRecord, shot3_id).cleanup_after is None  # type: ignore[union-attr]
                pub_rec = db.get(ArticlePublication, pub_id)
                assert pub_rec is not None and pub_rec.screenshot_file_id == shot3_id
                s3 = db.get(FileRecord, shot3_id)
                assert s3 is not None
                s3.status = "DELETING"
                db.flush()
                s3.status = "DELETED"
                s3.deleted_at = now
                db.commit()
                damaged = file_service.find_referenced_deleted_files(db)
                assert len(damaged) == 1
                assert damaged[0].table_name == "article_publications"
                assert damaged[0].column_name == "screenshot_file_id"
                assert damaged[0].file_id == shot3_id
        finally:
            engine.dispose()
