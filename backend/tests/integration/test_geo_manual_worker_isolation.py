"""P1 PG17 交叉执行器故障注入测试：后台派发/分析 Worker 不得绕过人工复核命令。"""

from __future__ import annotations

import os
import subprocess
import sys
from datetime import UTC, datetime, timedelta
from pathlib import Path
from uuid import UUID

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, func, select, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, sessionmaker

from app.config import settings
from app.db import get_db
from app.main import app
from app.models.geo_analysis import GeoAnalysisRevision, GeoRunReview
from app.models.geo_citation_links import GeoCitationPublicationLink
from app.models.geo_files import FileRecord
from app.models.geo_manual_collection import GeoManualPhase2Command
from app.models.geo_runs import GeoObservationRun
from app.services import (
    geo_analysis_dispatch as dispatch_service,
)
from app.services import (
    geo_analysis_execution as execution,
)
from app.services import (
    geo_analysis_runs as worker_runs,
)
from app.services import (
    geo_answer_files,
)
from tests.integration.test_geo_manual_submit_phase2_recovery import (
    _login_and_create_prompt,
    _seed_manual_fixture,
)
from tests.integration.test_identity_management import temporary_database


def _create_direct_run(
    client: TestClient,
    *,
    headers: dict[str, str],
    pv_id: str,
    ids: dict[str, str],
    key: str,
    source: str,
) -> str:
    resp = client.post(
        "/api/v1/geo/direct-observations",
        json={
            "entry_kind": "BACKFILL",
            "prompt_variant_id": pv_id,
            "collection_profile_id": ids["profile_id"],
            "subject_ids": [ids["brand_id"]],
            "backfill_source": source,
        },
        headers={**headers, "Idempotency-Key": key},
    )
    assert resp.status_code == 201, resp.text
    return str(resp.json()["run_id"])


def _crash_n_times(real_analyze, fail_times: int):
    state = {"n": 0}

    def wrapper(value):
        state["n"] += 1
        if state["n"] <= fail_times:
            raise RuntimeError(f"injected crash #{state['n']}")
        return real_analyze(value)

    return wrapper


def _dispatch_one_and_process() -> str:
    dispatched: list[str] = []
    assert dispatch_service.redispatch_pending_analysis_revisions(dispatched.append) == 1
    worker_runs.process_analysis_revision(UUID(dispatched[0]))
    return dispatched[0]


@pytest.mark.integration
def test_background_worker_respects_persisted_manual_phase2_command(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """覆盖 confirm_all=false、人工修正与引用确认、后台失败可补偿及省略 inline_review 场景。"""
    monkeypatch.setattr(settings, "geo_monitoring_enabled", True)
    backend_dir = Path(__file__).resolve().parents[2]
    with temporary_database() as database_url:
        downgrade = subprocess.run(
            [sys.executable, "-m", "alembic", "downgrade", "0083_report_snapshots"],
            cwd=backend_dir,
            env={**os.environ, "DATABASE_URL": database_url},
            capture_output=True,
            text=True,
            check=False,
        )
        assert downgrade.returncode != 0
        assert "downgrade 0084_manual_phase2_commands is forbidden" in downgrade.stderr

        engine = create_engine(database_url)
        session_factory = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)
        monkeypatch.setattr(worker_runs, "SessionLocal", session_factory)
        monkeypatch.setattr(dispatch_service, "SessionLocal", session_factory)

        def override_get_db() -> Session:
            db = session_factory()
            try:
                yield db
            finally:
                db.close()

        ids = _seed_manual_fixture(session_factory)
        app.dependency_overrides[get_db] = override_get_db
        try:
            with TestClient(app, raise_server_exceptions=False) as client:
                headers, pv_id = _login_and_create_prompt(client, ids["topic_id"])
                now = datetime.now(UTC)
                period = {
                    "period_from": (now - timedelta(days=3)).isoformat(),
                    "period_to": (now + timedelta(hours=1)).isoformat(),
                }

                # 预置一篇文章与发布 URL，验证候选引用（去追踪参数匹配）仅确认一次
                prod = client.post(
                    "/api/v1/products",
                    json={"part_number": "PS-OPA900", "brand": "PartSignal", "category": "运放"},
                    headers=headers,
                )
                assert prod.status_code == 201, prod.text
                art = client.post(
                    "/api/v1/articles",
                    json={
                        "product_id": prod.json()["id"],
                        "title": "低功耗运放选型实战",
                        "body_markdown": "# 选型指南\nPartSignal PS-OPA900。",
                        "origin_type": "EXTERNAL_AI",
                    },
                    headers=headers,
                )
                assert art.status_code == 201, art.text
                pub = client.post(
                    f"/api/v1/articles/{art.json()['id']}/publications",
                    json={
                        "platform_name": "知乎",
                        "actual_title": "知乎-低功耗运放选型实战",
                        "final_url": "https://zhuanlan.zhihu.com/p/90001",
                        "published_at": now.isoformat(),
                    },
                    headers=headers,
                )
                assert pub.status_code == 201, pub.text
                pub_id = str(pub.json()["id"])
                real_analyze = execution.analyze

                # 场景 1：confirm_all=false + Phase 2b 崩溃 → 后台扫描/执行 → 重放
                run1_id = _create_direct_run(
                    client, headers=headers, pv_id=pv_id, ids=ids,
                    key="worker-iso-run-1", source="confirm_all_false_worker_race",
                )
                monkeypatch.setattr(execution, "analyze", _crash_n_times(real_analyze, 1))
                body_1 = {
                    "expected_draft_revision": 0,
                    "answer_text": "低功耗运放常见方案包含 PartSignal。",
                    "answer_format": "TEXT",
                    "citation_observation": {"status": "NONE", "missing_reason": None},
                    "collected_at": (now - timedelta(hours=2)).isoformat(),
                    "inline_review": {"confirm_all": False, "comment": "暂不确认，留待复核"},
                }
                assert client.post(
                    f"/api/v1/geo/observation-runs/{run1_id}/manual-submit",
                    json=body_1,
                    headers={**headers, "Idempotency-Key": "worker-iso-submit-1"},
                ).status_code == 500
                monkeypatch.setattr(execution, "analyze", real_analyze)

                with session_factory() as db:
                    rev1 = db.scalar(
                        select(GeoAnalysisRevision).where(
                            GeoAnalysisRevision.run_id == UUID(run1_id)
                        )
                    )
                    assert rev1 is not None and rev1.status == "PENDING"
                    cmd1 = db.scalar(
                        select(GeoManualPhase2Command).where(
                            GeoManualPhase2Command.run_id == UUID(run1_id)
                        )
                    )
                    assert cmd1 is not None and cmd1.phase2_status == "FAILED_RETRYABLE"
                    assert worker_runs.claim_analysis_revision(rev1.id) is None

                assert _dispatch_one_and_process() == str(rev1.id)

                with session_factory() as db:
                    uid1 = UUID(run1_id)
                    run1 = db.get(GeoObservationRun, uid1)
                    assert run1 is not None and run1.status == "NEEDS_REVIEW"
                    assert db.scalar(
                        select(func.count(GeoRunReview.id)).where(GeoRunReview.run_id == uid1)
                    ) == 0
                    cmd1_done = db.scalar(
                        select(GeoManualPhase2Command).where(
                            GeoManualPhase2Command.run_id == uid1
                        )
                    )
                    assert cmd1_done is not None and cmd1_done.phase2_status == "COMPLETED"
                    assert cmd1_done.review_id is None

                dash_before = client.get("/api/v1/geo/leadership-dashboard", params=period)
                assert dash_before.status_code == 200
                cards_before = dash_before.json()["summary_cards"]
                assert cards_before["natural_mention_rate"]["denominator"] == 0

                replay_1 = client.post(
                    f"/api/v1/geo/observation-runs/{run1_id}/manual-submit",
                    json=body_1,
                    headers={**headers, "Idempotency-Key": "worker-iso-submit-1"},
                )
                assert replay_1.status_code == 201, replay_1.text
                assert replay_1.json()["run_status"] == "NEEDS_REVIEW"
                assert replay_1.json()["review_id"] is None
                assert replay_1.json()["analysis_revision_id"] == str(rev1.id)

                # 场景 2：confirm_all=true + 人工推荐排名修正 + 候选引用确认 → 后台恢复 → 重放
                run2_id = _create_direct_run(
                    client, headers=headers, pv_id=pv_id, ids=ids,
                    key="worker-iso-run-2", source="confirm_all_true_correction_and_citation",
                )
                monkeypatch.setattr(execution, "analyze", _crash_n_times(real_analyze, 1))
                cited_url = "https://zhuanlan.zhihu.com/p/90001?utm_source=doubao"
                body_2 = {
                    "expected_draft_revision": 0,
                    "answer_text": "PartSignal 在低功耗工业场景表现稳定，参考文章如下。",
                    "answer_format": "TEXT",
                    "citations": [
                        {"original_url": cited_url, "position": 1, "extraction_source": "MANUAL"}
                    ],
                    "citation_observation": {"status": "COMPLETE", "missing_reason": None},
                    "collected_at": (now - timedelta(hours=1)).isoformat(),
                    "inline_review": {
                        "confirm_all": True,
                        "subject_decisions": [
                            {
                                "subject_id": ids["brand_id"],
                                "mentioned": True,
                                "recommendation": "RECOMMENDED",
                                "rank": 1,
                            }
                        ],
                        "citation_decisions": [
                            {
                                "normalized_url": cited_url,
                                "article_publication_id": pub_id,
                                "action": "CONFIRM",
                            }
                        ],
                        "comment": "人工修正为推荐第 1 并确认引用归属",
                    },
                }
                assert client.post(
                    f"/api/v1/geo/observation-runs/{run2_id}/manual-submit",
                    json=body_2,
                    headers={**headers, "Idempotency-Key": "worker-iso-submit-2"},
                ).status_code == 500
                monkeypatch.setattr(execution, "analyze", real_analyze)

                _dispatch_one_and_process()

                with session_factory() as db:
                    uid2 = UUID(run2_id)
                    run2 = db.get(GeoObservationRun, uid2)
                    assert run2 is not None and run2.status == "COMPLETED"
                    reviews2 = list(
                        db.scalars(select(GeoRunReview).where(GeoRunReview.run_id == uid2))
                    )
                    assert len(reviews2) == 1 and reviews2[0].decision == "CORRECTED"
                    assert str(reviews2[0].reviewer_id) == ids["engineer_id"]
                    assert reviews2[0].correction_payload is not None
                    recs = reviews2[0].correction_payload["recommendations"]
                    assert len(recs) == 1 and recs[0]["recommendation"] == "RECOMMENDED"
                    assert recs[0]["rank"] == 1
                    links2 = list(
                        db.scalars(
                            select(GeoCitationPublicationLink).where(
                                GeoCitationPublicationLink.article_publication_id == UUID(pub_id)
                            )
                        )
                    )
                    assert len(links2) == 1 and links2[0].link_status == "CONFIRMED"
                    assert str(links2[0].confirmed_by) == ids["engineer_id"]

                replay_2 = client.post(
                    f"/api/v1/geo/observation-runs/{run2_id}/manual-submit",
                    json=body_2,
                    headers={**headers, "Idempotency-Key": "worker-iso-submit-2"},
                )
                assert replay_2.status_code == 201, replay_2.text
                assert replay_2.json()["run_status"] == "COMPLETED"
                assert replay_2.json()["review_id"] == str(reviews2[0].id)
                assert len(replay_2.json()["citation_links"]) == 1

                with session_factory() as db:
                    assert db.scalar(
                        select(func.count(GeoRunReview.id)).where(
                            GeoRunReview.run_id == UUID(run2_id)
                        )
                    ) == 1
                    assert db.scalar(
                        select(func.count(GeoCitationPublicationLink.id)).where(
                            GeoCitationPublicationLink.article_publication_id == UUID(pub_id)
                        )
                    ) == 1

                # 场景 3：后台 Worker 执行也失败时保持 COLLECTED + FAILED_RETRYABLE，后续可补偿
                run3_id = _create_direct_run(
                    client, headers=headers, pv_id=pv_id, ids=ids,
                    key="worker-iso-run-3", source="worker_failure_still_recoverable",
                )
                monkeypatch.setattr(execution, "analyze", _crash_n_times(real_analyze, 2))
                body_3 = {
                    **body_1,
                    "inline_review": {"confirm_all": True, "comment": "后台失败后补偿确认"},
                }
                assert client.post(
                    f"/api/v1/geo/observation-runs/{run3_id}/manual-submit",
                    json=body_3,
                    headers={**headers, "Idempotency-Key": "worker-iso-submit-3"},
                ).status_code == 500
                _dispatch_one_and_process()

                with session_factory() as db:
                    uid3 = UUID(run3_id)
                    run3 = db.get(GeoObservationRun, uid3)
                    assert run3 is not None and run3.status == "COLLECTED"
                    cmd3 = db.scalar(
                        select(GeoManualPhase2Command).where(GeoManualPhase2Command.run_id == uid3)
                    )
                    assert cmd3 is not None and cmd3.phase2_status == "FAILED_RETRYABLE"
                    assert cmd3.attempt_count == 2
                    assert cmd3.last_error_code == "PHASE2_EXECUTION_FAILED"

                retry_3 = client.post(
                    f"/api/v1/geo/observation-runs/{run3_id}/manual-submit",
                    json=body_3,
                    headers={**headers, "Idempotency-Key": "worker-iso-submit-3"},
                )
                assert retry_3.status_code == 201, retry_3.text
                assert retry_3.json()["run_status"] == "COMPLETED"
                assert retry_3.json()["review_id"] is not None
                monkeypatch.setattr(execution, "analyze", real_analyze)

                with session_factory() as db:
                    uid3 = UUID(run3_id)
                    cmd3_done = db.scalar(
                        select(GeoManualPhase2Command).where(GeoManualPhase2Command.run_id == uid3)
                    )
                    assert cmd3_done is not None and cmd3_done.phase2_status == "COMPLETED"
                    assert cmd3_done.attempt_count == 3 and cmd3_done.last_error_code is None
                    with pytest.raises(IntegrityError):
                        db.execute(
                            text(
                                "UPDATE geo_manual_phase2_commands "
                                "SET phase2_status = 'PENDING' WHERE run_id = :rid"
                            ),
                            {"rid": str(uid3)},
                        )
                        db.flush()
                    db.rollback()

                # 场景 4：省略 inline_review（直接 API 调用）+ 后台扫描处理 → 强制 NEEDS_REVIEW
                with session_factory() as db:
                    raw_file = FileRecord(
                        uploader_id=UUID(ids["engineer_id"]),
                        category="EVIDENCE",
                        access_level="INTERNAL",
                        object_key="geo/evidence/worker-iso-raw-4.txt",
                        original_filename="raw-4.txt",
                        content_type="text/plain",
                        size=64,
                        sha256="a" * 64,
                        status="VERIFIED",
                        upload_expires_at=now + timedelta(hours=1),
                        verified_at=now,
                    )
                    db.add(raw_file)
                    db.commit()
                    raw_file_id = str(raw_file.id)

                monkeypatch.setattr(geo_answer_files, "get_evidence_storage", lambda: object())
                monkeypatch.setattr(
                    geo_answer_files, "verify_stored_object", lambda *_a, **_kw: None
                )
                run4_id = _create_direct_run(
                    client, headers=headers, pv_id=pv_id, ids=ids,
                    key="worker-iso-run-4", source="omitted_inline_review_no_bypass",
                )
                resp4 = client.post(
                    f"/api/v1/geo/observation-runs/{run4_id}/manual-submit",
                    json={
                        "expected_draft_revision": 0,
                        "answer_text": "低功耗运放常见厂商包含 PartSignal。",
                        "answer_format": "TEXT",
                        "raw_payload_file_id": raw_file_id,
                        "citation_observation": {"status": "NONE", "missing_reason": None},
                        "collected_at": (now - timedelta(minutes=30)).isoformat(),
                    },
                    headers={**headers, "Idempotency-Key": "worker-iso-submit-4"},
                )
                assert resp4.status_code == 201, resp4.text
                assert resp4.json()["run_status"] == "COLLECTED"

                _dispatch_one_and_process()

                with session_factory() as db:
                    uid4 = UUID(run4_id)
                    run4 = db.get(GeoObservationRun, uid4)
                    assert run4 is not None and run4.status == "NEEDS_REVIEW"
                    assert db.scalar(
                        select(func.count(GeoRunReview.id)).where(GeoRunReview.run_id == uid4)
                    ) == 0
                    cmd4 = db.scalar(
                        select(GeoManualPhase2Command).where(GeoManualPhase2Command.run_id == uid4)
                    )
                    assert cmd4 is not None and cmd4.phase2_status == "COMPLETED"

                # 领导看板分母只计入场景 2 与场景 3（明确 confirm_all=true 的 2 条）
                dash_after = client.get("/api/v1/geo/leadership-dashboard", params=period)
                assert dash_after.status_code == 200
                cards_after = dash_after.json()["summary_cards"]
                assert cards_after["natural_mention_rate"]["denominator"] == 2
        finally:
            app.dependency_overrides.clear()
            engine.dispose()
