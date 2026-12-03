"""收口复审 P1/P2 回归测试：存量 FAILED、过期 ANALYZING、POST /reviews 收敛与去重校验。"""

from __future__ import annotations

import os
import subprocess
import sys
import uuid
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import UTC, datetime, timedelta
from pathlib import Path
from uuid import UUID

import psycopg
import pytest
from fastapi.testclient import TestClient
from psycopg import sql
from sqlalchemy import create_engine, func, select, text
from sqlalchemy.orm import sessionmaker

from app.config import settings
from app.db import get_db
from app.main import app
from app.models.geo_analysis import GeoAnalysisRevision
from app.models.geo_answers import GeoAnswerSnapshot
from app.models.geo_files import FileRecord
from app.models.geo_manual_collection import GeoManualPhase2Command, GeoManualSubmission
from app.models.geo_prompt_variants import GeoPromptVariant
from app.models.geo_runs import GeoObservationRun
from app.models.identity import User
from app.schemas.geo_answers import GeoRawPayloadSummary
from app.schemas.geo_daily_checklist import GeoDirectManualObservationCreate
from app.schemas.geo_runs import GeoRunEntryKind
from app.services import geo_analysis_dispatch as dispatch_service
from app.services import geo_analysis_runs as worker_runs
from app.services import geo_answer_files, geo_reanalysis
from app.services.geo_direct_observation import create_direct_manual_observation
from tests.integration.test_geo_manual_submit_phase2_recovery import (
    _seed_manual_fixture,
)
from tests.integration.test_geo_manual_worker_isolation import _create_direct_run
from tests.integration.test_identity_management import _psycopg_url, _replace_database


def _run_alembic(url: str, *args: str) -> subprocess.CompletedProcess[str]:
    env = {**os.environ, "DATABASE_URL": url}
    return subprocess.run(
        [sys.executable, "-m", "alembic", "-c", "alembic.ini", *args],
        cwd=Path(__file__).resolve().parents[2],
        env=env,
        capture_output=True,
        text=True,
    )


@contextmanager
def _database_at_0083() -> Iterator[str]:
    source_url = os.getenv("PARTSIGNAL_TEST_DATABASE_URL")
    if source_url is None and os.getenv("APP_ENV") == "test":
        source_url = os.getenv("DATABASE_URL")
    if not source_url:
        pytest.skip("未设置 PostgreSQL 测试环境")
    db_name = f"partsignal_closing_{uuid.uuid4().hex[:10]}"
    with psycopg.connect(_psycopg_url(source_url), autocommit=True) as conn:
        conn.execute(sql.SQL("CREATE DATABASE {}").format(sql.Identifier(db_name)))
    test_url = _replace_database(source_url, db_name)
    sa_url = test_url.replace("postgresql://", "postgresql+psycopg://", 1)
    up = _run_alembic(sa_url, "upgrade", "0083_report_snapshots")
    assert up.returncode == 0, up.stderr
    try:
        yield sa_url
    finally:
        with psycopg.connect(_psycopg_url(source_url), autocommit=True) as conn:
            conn.execute(
                sql.SQL("DROP DATABASE {} WITH (FORCE)").format(sql.Identifier(db_name))
            )


def _seed_verified_raw_file(session_factory, uploader_id: UUID, name: str) -> str:
    now = datetime.now(UTC)
    with session_factory() as db:
        raw_file = FileRecord(
            uploader_id=uploader_id,
            category="EVIDENCE",
            access_level="INTERNAL",
            object_key=f"geo/evidence/{name}.txt",
            original_filename=f"{name}.txt",
            content_type="text/plain",
            size=64,
            sha256="a" * 64,
            status="VERIFIED",
            upload_expires_at=now + timedelta(hours=1),
            verified_at=now,
        )
        db.add(raw_file)
        db.commit()
        return str(raw_file.id)


@pytest.mark.integration
def test_closing_p1_legacy_failed_and_expired_analyzing_and_manual_review_reconcile(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """验证：
    1) 0084 对存量无成功分析的 FAILED 人工 Run 回填为 SUPERSEDED，/reanalyze 正常；
    2) ANALYZING 人工 Run 租约过期进入 FAILED 时标记 SUPERSEDED，/reanalyze 正常；
    3) NEEDS_REVIEW 未对账窗口内通过 POST /reviews 复核后收敛命令为 COMPLETED；
    4) 重复 subject_id 或同 URL 双 CONFIRM 的 inline_review 被 422 拒绝。
    """
    monkeypatch.setattr(settings, "geo_monitoring_enabled", True)
    monkeypatch.setattr(geo_answer_files, "get_evidence_storage", lambda: object())
    monkeypatch.setattr(geo_answer_files, "verify_stored_object", lambda *_a, **_kw: None)

    with _database_at_0083() as url:
        engine = create_engine(url, future=True)
        local_session = sessionmaker(bind=engine, autoflush=True, expire_on_commit=False)

        def override_db():
            with local_session() as session:
                yield session

        monkeypatch.setattr(worker_runs, "SessionLocal", local_session)
        monkeypatch.setattr(dispatch_service, "SessionLocal", local_session)
        monkeypatch.setattr(geo_reanalysis, "SessionLocal", local_session)
        monkeypatch.setattr(geo_reanalysis, "dispatch_revision", lambda *_a, **_kw: None)
        app.dependency_overrides[get_db] = override_db
        try:
            ids = _seed_manual_fixture(local_session)
            actor_id = UUID(ids["engineer_id"])
            with local_session() as db:
                db.execute(
                    text("UPDATE users SET account_type = 'ADMIN' WHERE id = :uid"),
                    {"uid": actor_id},
                )
                pv = GeoPromptVariant(
                    query_topic_id=UUID(ids["topic_id"]),
                    prompt_text="低功耗运放推荐哪些品牌?",
                    mention_mode="UNBRANDED",
                    prompt_category="NATURAL_DEMAND",
                    language_code="zh-cn",
                    region_code="CN",
                    priority="CORE",
                    is_active=True,
                    revision=0,
                    created_by=actor_id,
                )
                db.add(pv)
                db.commit()
                pv_id = str(pv.id)
            with local_session() as db:
                admin = db.get(User, actor_id)
                assert admin is not None
                created = create_direct_manual_observation(
                    db,
                    payload=GeoDirectManualObservationCreate(
                        entry_kind=GeoRunEntryKind.BACKFILL,
                        prompt_variant_id=UUID(pv_id),
                        collection_profile_id=UUID(ids["profile_id"]),
                        subject_ids=[UUID(ids["brand_id"])],
                        backfill_source="存量失败回归",
                    ),
                    actor=admin,
                    request_id="req-closing-legacy-failed-1",
                )
                legacy_run_id = str(created.run_id)
            with TestClient(app) as client:
                # 在 0083 上构造存量 FAILED 人工 Run（无 current_analysis_revision_id）
                with local_session() as db:
                    run_uuid = UUID(legacy_run_id)
                    legacy_run = db.get(GeoObservationRun, run_uuid)
                    assert legacy_run is not None
                    now = datetime.now(UTC)
                    ans = GeoAnswerSnapshot(
                        run_id=run_uuid,
                        prompt_text=legacy_run.input_snapshot["prompt"]["prompt_text"],
                        answer_text="PartSignal 工业运放方案",
                        answer_format="TEXT",
                        raw_payload_summary=GeoRawPayloadSummary().model_dump(mode="json"),
                        citation_count=0,
                        collected_at=now,
                    )
                    db.add(ans)
                    db.flush()
                    ans_id = ans.id
                    db.execute(
                        text(
                            "UPDATE geo_observation_runs "
                            "SET status = 'COLLECTED', started_at = :now, collected_at = :now, "
                            "revision = revision + 1 WHERE id = :rid"
                        ),
                        {"rid": run_uuid, "now": now},
                    )
                    db.execute(
                        text(
                            "INSERT INTO geo_manual_submissions ("
                            "identity_hash, request_hash, run_id, answer_snapshot_id, "
                            "submitted_by, run_revision, draft_revision, created_at"
                            ") VALUES (:ih, :rh, :rid, :aid, :uid, 1, 0, :now)"
                        ),
                        {
                            "ih": "1" * 64,
                            "rh": "2" * 64,
                            "rid": run_uuid,
                            "aid": ans_id,
                            "uid": actor_id,
                            "now": now,
                        },
                    )
                    db.execute(
                        text(
                            "UPDATE geo_observation_runs "
                            "SET status = 'ANALYZING', lease_token = gen_random_uuid(), "
                            "lease_expires_at = :exp, revision = revision + 1 "
                            "WHERE id = :rid"
                        ),
                        {"rid": run_uuid, "exp": now + timedelta(minutes=5)},
                    )
                    db.execute(
                        text(
                            "UPDATE geo_observation_runs "
                            "SET status = 'FAILED', error_stage = 'ANALYSIS', "
                            "error_code = 'ANALYSIS_FAILED', error_summary = 'legacy fail', "
                            "finished_at = :now, lease_token = NULL, lease_expires_at = NULL, "
                            "revision = revision + 1 WHERE id = :rid"
                        ),
                        {"rid": run_uuid, "now": now},
                    )
                    db.commit()

                # 真实从 0083 升至 head（含 0084/0085/0087）并校验存量 FAILED 自动回填为 SUPERSEDED
                up = _run_alembic(url, "upgrade", "head")
                assert up.returncode == 0, up.stderr
                login = client.post(
                    "/api/v1/auth/login",
                    json={"username": "ops_p1_recovery", "password": "OpsPass12345!"},
                )
                assert login.status_code == 200, login.text
                headers = {"X-CSRF-Token": login.json()["csrf_token"]}
                with local_session() as db:
                    cmd = db.get(GeoManualPhase2Command, "1" * 64)
                    assert cmd is not None
                    assert cmd.phase2_status == "SUPERSEDED"

                # 存量 FAILED Run 执行 /reanalyze 必须可被通用 Worker 正常分析完成
                with local_session() as db:
                    legacy_after = db.get(GeoObservationRun, UUID(legacy_run_id))
                    assert legacy_after is not None
                    legacy_rev = legacy_after.revision
                re_resp = client.post(
                    f"/api/v1/geo/observation-runs/{legacy_run_id}/reanalyze",
                    json={"expected_revision": legacy_rev, "reason": "RETRY_FAILED"},
                    headers=headers,
                )
                assert re_resp.status_code == 200, re_resp.text
                rev_id = UUID(re_resp.json()["analysis_revision_id"])
                worker_runs.process_analysis_revision(rev_id)
                with local_session() as db:
                    rev = db.get(GeoAnalysisRevision, rev_id)
                    assert rev is not None and rev.status == "COMPLETED"

                # 场景 2：ANALYZING 人工 Run 租约过期进入 FAILED 时同步收敛 cmd 为 SUPERSEDED
                raw_file_1 = _seed_verified_raw_file(local_session, actor_id, "closing-exp-1")
                exp_run_id = _create_direct_run(
                    client,
                    headers=headers,
                    pv_id=pv_id,
                    ids=ids,
                    key="closing-expired-analyzing-1",
                    source="过期租约回归",
                )
                sub_exp = client.post(
                    f"/api/v1/geo/observation-runs/{exp_run_id}/manual-submit",
                    json={
                        "expected_draft_revision": 0,
                        "answer_text": "PartSignal 工业运放方案。",
                        "collected_at": datetime.now(UTC).isoformat(),
                        "raw_payload_file_id": raw_file_1,
                        "citations": [],
                        "citation_observation": {"status": "NONE", "missing_reason": None},
                    },
                    headers={**headers, "Idempotency-Key": "closing-expired-submit-1"},
                )
                assert sub_exp.status_code == 201, sub_exp.text
                exp_aid = worker_runs.prepare_collected_run(UUID(exp_run_id))
                assert exp_aid is not None
                with local_session() as db:
                    now_exp = datetime.now(UTC)
                    lease_exp = now_exp + timedelta(minutes=5)
                    tok = UUID("33333333-3333-4333-8333-333333333333")
                    db.execute(
                        text(
                            "UPDATE geo_observation_runs SET status = 'ANALYZING', "
                            "lease_token = :tok, lease_expires_at = :exp, "
                            "revision = revision + 1 WHERE id = :rid"
                        ),
                        {"tok": tok, "exp": lease_exp, "rid": UUID(exp_run_id)},
                    )
                    db.execute(
                        text(
                            "UPDATE geo_analysis_jobs SET claimed_at = :now, "
                            "lease_token = :tok, lease_expires_at = :exp "
                            "WHERE analysis_revision_id = :aid"
                        ),
                        {"tok": tok, "now": now_exp, "exp": lease_exp, "aid": exp_aid},
                    )
                    db.commit()
                assert (
                    dispatch_service.recover_expired_analysis_revisions(
                        now=lease_exp + timedelta(minutes=1)
                    )
                    == 1
                )
                with local_session() as db:
                    exp_run = db.get(GeoObservationRun, UUID(exp_run_id))
                    exp_cmd = db.scalar(
                        select(GeoManualPhase2Command).where(
                            GeoManualPhase2Command.run_id == UUID(exp_run_id)
                        )
                    )
                    assert exp_run is not None and exp_run.status == "FAILED"
                    assert exp_cmd is not None and exp_cmd.phase2_status == "SUPERSEDED"
                    exp_rev = exp_run.revision
                re_exp = client.post(
                    f"/api/v1/geo/observation-runs/{exp_run_id}/reanalyze",
                    json={"expected_revision": exp_rev, "reason": "RETRY_FAILED"},
                    headers=headers,
                )
                assert re_exp.status_code == 200, re_exp.text
                re_exp_aid = UUID(re_exp.json()["analysis_revision_id"])
                worker_runs.process_analysis_revision(re_exp_aid)
                with local_session() as db:
                    rev_exp = db.get(GeoAnalysisRevision, re_exp_aid)
                    assert rev_exp is not None and rev_exp.status == "COMPLETED"

                # 场景 3：NEEDS_REVIEW 未对账窗口内通过 POST /reviews 复核后同步收敛命令
                raw_file_2 = _seed_verified_raw_file(local_session, actor_id, "closing-rev-2")
                re_win_run_id = _create_direct_run(
                    client,
                    headers=headers,
                    pv_id=pv_id,
                    ids=ids,
                    key="closing-review-reconcile-2",
                    source="对账窗口复核回归",
                )
                sub2 = client.post(
                    f"/api/v1/geo/observation-runs/{re_win_run_id}/manual-submit",
                    json={
                        "expected_draft_revision": 0,
                        "answer_text": "PartSignal 运放选型参考。",
                        "collected_at": datetime.now(UTC).isoformat(),
                        "raw_payload_file_id": raw_file_2,
                        "citations": [],
                        "citation_observation": {"status": "NONE", "missing_reason": None},
                    },
                    headers={**headers, "Idempotency-Key": "closing-review-submit-2"},
                )
                assert sub2.status_code == 201, sub2.text
                prep_id = worker_runs.prepare_collected_run(UUID(re_win_run_id))
                assert prep_id is not None
                with local_session() as db:
                    now2 = datetime.now(UTC)
                    db.execute(
                        text(
                            "UPDATE geo_analysis_jobs SET claimed_at = :now, "
                            "lease_token = NULL, lease_expires_at = NULL "
                            "WHERE analysis_revision_id = :aid"
                        ),
                        {"now": now2, "aid": prep_id},
                    )
                    db.execute(
                        text(
                            "UPDATE geo_analysis_revisions SET status = 'COMPLETED', "
                            "finished_at = :now, review_required_reasons = '[\"MANUAL\"]'::jsonb "
                            "WHERE id = :aid"
                        ),
                        {"now": now2, "aid": prep_id},
                    )
                    db.execute(
                        text(
                            "UPDATE geo_observation_runs SET status = 'ANALYZING', "
                            "lease_token = gen_random_uuid(), lease_expires_at = :exp, "
                            "revision = revision + 1 WHERE id = :rid"
                        ),
                        {"rid": UUID(re_win_run_id), "exp": now2 + timedelta(minutes=5)},
                    )
                    db.execute(
                        text(
                            "UPDATE geo_observation_runs SET status = 'NEEDS_REVIEW', "
                            "lease_token = NULL, lease_expires_at = NULL, "
                            "revision = revision + 1 WHERE id = :rid"
                        ),
                        {"rid": UUID(re_win_run_id)},
                    )
                    db.execute(
                        text(
                            "UPDATE geo_observation_runs "
                            "SET current_analysis_revision_id = :aid, revision = revision + 1 "
                            "WHERE id = :rid"
                        ),
                        {"aid": prep_id, "rid": UUID(re_win_run_id)},
                    )
                    db.commit()
                    expected_rev = db.get(GeoObservationRun, UUID(re_win_run_id))
                    assert expected_rev is not None
                    run_rev_for_review = expected_rev.revision

                rv_resp = client.post(
                    f"/api/v1/geo/observation-runs/{re_win_run_id}/review",
                    json={
                        "analysis_revision_id": str(prep_id),
                        "expected_run_revision": run_rev_for_review,
                        "decision": "CONFIRMED",
                        "correction_payload": None,
                        "comment": "人工独立复核确认",
                    },
                    headers=headers,
                )
                assert rv_resp.status_code == 201, rv_resp.text
                with local_session() as db:
                    cmd2 = db.scalar(
                        select(GeoManualPhase2Command).where(
                            GeoManualPhase2Command.run_id == UUID(re_win_run_id)
                        )
                    )
                    assert cmd2 is not None
                    assert cmd2.phase2_status == "COMPLETED"
                    assert str(cmd2.review_id) == rv_resp.json()["review"]["id"]
                    run2_after = db.get(GeoObservationRun, UUID(re_win_run_id))
                    assert run2_after is not None
                    run2_rev = run2_after.revision

                re2 = client.post(
                    f"/api/v1/geo/observation-runs/{re_win_run_id}/reanalyze",
                    json={"expected_revision": run2_rev, "reason": "RULES_UPDATED"},
                    headers=headers,
                )
                assert re2.status_code == 200, re2.text
                re2_id = UUID(re2.json()["analysis_revision_id"])
                worker_runs.process_analysis_revision(re2_id)
                with local_session() as db:
                    rev_after = db.get(GeoAnalysisRevision, re2_id)
                    assert rev_after is not None and rev_after.status == "COMPLETED"

                # 场景 4：重复 subject_id 与同 URL 双 CONFIRM 在 Phase 1 前被 422 阻断
                bad_run_id = _create_direct_run(
                    client,
                    headers=headers,
                    pv_id=pv_id,
                    ids=ids,
                    key="closing-dup-inline-1",
                    source="毒丸校验回归",
                )
                dup_subj = client.post(
                    f"/api/v1/geo/observation-runs/{bad_run_id}/manual-submit",
                    json={
                        "expected_draft_revision": 0,
                        "answer_text": "PartSignal 测试回答",
                        "collected_at": datetime.now(UTC).isoformat(),
                        "citations": [],
                        "citation_observation": {"status": "NONE", "missing_reason": None},
                        "inline_review": {
                            "confirm_all": True,
                            "subject_decisions": [
                                {"subject_id": ids["brand_id"], "mentioned": True},
                                {"subject_id": ids["brand_id"], "mentioned": False},
                            ],
                        },
                    },
                    headers={**headers, "Idempotency-Key": "closing-dup-subj"},
                )
                assert dup_subj.status_code == 422, dup_subj.text

                pub_a = "11111111-1111-4111-8111-111111111111"
                pub_b = "22222222-2222-4222-8222-222222222222"
                dup_cit = client.post(
                    f"/api/v1/geo/observation-runs/{bad_run_id}/manual-submit",
                    json={
                        "expected_draft_revision": 0,
                        "answer_text": "PartSignal 测试回答",
                        "collected_at": datetime.now(UTC).isoformat(),
                        "citations": [],
                        "citation_observation": {"status": "NONE", "missing_reason": None},
                        "inline_review": {
                            "confirm_all": True,
                            "citation_decisions": [
                                {
                                    "normalized_url": "https://example.com/a",
                                    "article_publication_id": pub_a,
                                    "action": "CONFIRM",
                                },
                                {
                                    "normalized_url": "https://example.com/a",
                                    "article_publication_id": pub_b,
                                    "action": "CONFIRM",
                                },
                            ],
                        },
                    },
                    headers={**headers, "Idempotency-Key": "closing-dup-cit"},
                )
                assert dup_cit.status_code == 422, dup_cit.text

                with local_session() as db:
                    run_bad = db.get(GeoObservationRun, UUID(bad_run_id))
                    assert run_bad is not None and run_bad.status == "PENDING"
                    sub_count = db.scalar(
                        select(func.count())
                        .select_from(GeoManualSubmission)
                        .where(GeoManualSubmission.run_id == UUID(bad_run_id))
                    )
                    assert sub_count == 0
        finally:
            app.dependency_overrides.pop(get_db, None)
            engine.dispose()
