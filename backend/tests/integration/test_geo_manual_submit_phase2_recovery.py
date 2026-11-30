"""P1-1 PG17 故障注入集成测试：人工提交阶段 2 崩溃后的同一幂等键恢复与并发安全。"""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime
from uuid import UUID, uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, func, select
from sqlalchemy.orm import Session, sessionmaker

from app.config import settings
from app.db import get_db
from app.main import app
from app.models.configuration import QueryTopic
from app.models.geo_analysis import GeoAnalysisRevision, GeoRunReview
from app.models.geo_analysis_worker import GeoAnalysisJob
from app.models.geo_answers import GeoAnswerSnapshot
from app.models.geo_catalog import GeoSubject, GeoSubjectAlias
from app.models.geo_manual_collection import GeoManualPhase2Command, GeoManualSubmission
from app.models.geo_runs import GeoObservationRun
from app.models.geo_surfaces import GeoCollectionProfile, GeoEngineSurface
from app.models.identity import User
from app.schemas.geo_manual_collection import GeoManualObservationSubmit
from app.schemas.geo_runs import GeoRunStatus
from app.security import hash_password
from app.services import geo_analysis_execution as execution
from app.services import geo_manual_collection as manual_service
from app.services import geo_manual_sync_analysis as sync_service
from tests.integration.test_identity_management import temporary_database


def _seed_manual_fixture(session_factory: sessionmaker[Session]) -> dict[str, str]:
    with session_factory() as db:
        engineer = User(
            username="ops_p1_recovery",
            display_name="故障恢复测试",
            password_hash=hash_password("OpsPass12345!"),
            account_type="ENGINEER",
            is_active=True,
            must_change_password=False,
        )
        db.add(engineer)
        db.flush()

        topic = QueryTopic(
            canonical_question="工业控制低功耗运放选型",
            intent_type="PRODUCT",
            variants=[],
            revision=0,
        )
        db.add(topic)
        db.flush()

        brand = GeoSubject(
            subject_type="OWN_BRAND",
            canonical_name="PartSignal",
            normalized_name="partsignal",
            display_name="PartSignal",
            is_active=True,
            revision=0,
            created_by=engineer.id,
        )
        db.add(brand)
        db.flush()
        db.add(
            GeoSubjectAlias(
                subject_id=brand.id,
                alias="PartSignal",
                normalized_alias="partsignal",
                alias_kind="NAME",
                is_active=True,
            )
        )
        surface = GeoEngineSurface(
            name="豆包",
            slug="doubao",
            surface_kind="CONSUMER_UI",
            provider_brand="CUSTOM",
            compliance_status="APPROVED",
            capabilities={
                "answer_text": True,
                "citations": True,
                "web_search_signal": True,
                "model_version": False,
                "usage": False,
                "cost": False,
            },
            is_active=True,
            revision=0,
            created_by=engineer.id,
        )
        db.add(surface)
        db.flush()
        profile = GeoCollectionProfile(
            engine_surface_id=surface.id,
            name="豆包故障恢复测试",
            collection_mode="MANUAL",
            adapter_key="manual",
            language_code="zh-cn",
            region_code="CN",
            login_state="AUTHENTICATED",
            web_search_policy="REQUESTED",
            settings_json={"require_screenshot": False},
            is_active=True,
            revision=0,
            created_by=engineer.id,
        )
        db.add(profile)
        db.commit()
        return {
            "engineer_id": str(engineer.id),
            "topic_id": str(topic.id),
            "brand_id": str(brand.id),
            "profile_id": str(profile.id),
        }


def _login_and_create_prompt(client: TestClient, topic_id: str) -> tuple[dict[str, str], str]:
    login = client.post(
        "/api/v1/auth/login",
        json={"username": "ops_p1_recovery", "password": "OpsPass12345!"},
    )
    assert login.status_code == 200
    headers = {"X-CSRF-Token": login.json()["csrf_token"]}
    pv = client.post(
        f"/api/v1/geo/query-topics/{topic_id}/prompt-variants",
        json={
            "query_topic_id": topic_id,
            "prompt_text": "低功耗运放推荐哪些品牌？",
            "mention_mode": "UNBRANDED",
            "prompt_category": "NATURAL_DEMAND",
            "language_code": "zh-cn",
            "region_code": "CN",
            "priority": "CORE",
        },
        headers=headers,
    )
    assert pv.status_code == 201
    return headers, pv.json()["id"]


@pytest.mark.integration
def test_manual_submit_phase2_fault_injection_and_idempotent_recovery(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """覆盖阶段 2 开始前崩溃、阶段 2a/2b 间崩溃、单条直录重放与并发重试四个恢复边界。"""
    monkeypatch.setattr(settings, "geo_monitoring_enabled", True)
    with temporary_database() as database_url:
        engine = create_engine(database_url)
        session_factory = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)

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

                # 场景 1：阶段 1 commit 成功 → 阶段 2 开始前强制抛异常 → 同 Idempotency-Key 重试恢复
                created = client.post(
                    "/api/v1/geo/direct-observations",
                    json={
                        "entry_kind": "BACKFILL",
                        "prompt_variant_id": pv_id,
                        "collection_profile_id": ids["profile_id"],
                        "subject_ids": [ids["brand_id"]],
                        "backfill_source": "阶段2前崩溃测试",
                    },
                    headers={**headers, "Idempotency-Key": "run-before-p2-001"},
                )
                assert created.status_code == 201, created.text
                run1_id = created.json()["run_id"]

                real_finalize = sync_service.finalize_manual_submission
                calls_before_p2 = {"n": 0}

                def crash_once_before_phase2(*args, **kwargs):
                    calls_before_p2["n"] += 1
                    if calls_before_p2["n"] == 1:
                        raise RuntimeError("injected crash before phase 2")
                    return real_finalize(*args, **kwargs)

                monkeypatch.setattr(
                    sync_service, "finalize_manual_submission", crash_once_before_phase2
                )
                submit_body_1 = {
                    "expected_draft_revision": 0,
                    "answer_text": "工业控制低功耗运放推荐 PartSignal。",
                    "answer_format": "TEXT",
                    "citation_observation": {"status": "NONE", "missing_reason": None},
                    "collected_at": datetime(2026, 11, 29, 4, 0, tzinfo=UTC).isoformat(),
                    "inline_review": {"confirm_all": True, "comment": "故障恢复后人工确认"},
                }
                fail_resp = client.post(
                    f"/api/v1/geo/observation-runs/{run1_id}/manual-submit",
                    json=submit_body_1,
                    headers={**headers, "Idempotency-Key": "submit-p2-crash-001"},
                )
                assert fail_resp.status_code == 500

                with session_factory() as db:
                    run1 = db.get(GeoObservationRun, UUID(run1_id))
                    assert run1 is not None and run1.status == "COLLECTED"
                    assert (
                        db.scalar(
                            select(func.count(GeoAnswerSnapshot.id)).where(
                                GeoAnswerSnapshot.run_id == run1.id
                            )
                        )
                        == 1
                    )
                    assert (
                        db.scalar(
                            select(func.count(GeoManualSubmission.identity_hash)).where(
                                GeoManualSubmission.run_id == run1.id
                            )
                        )
                        == 1
                    )
                    assert (
                        db.scalar(
                            select(func.count(GeoAnalysisRevision.id)).where(
                                GeoAnalysisRevision.run_id == run1.id
                            )
                        )
                        == 0
                    )
                    assert (
                        db.scalar(
                            select(func.count(GeoRunReview.id)).where(
                                GeoRunReview.run_id == run1.id
                            )
                        )
                        == 0
                    )
                    cmd1 = db.scalar(
                        select(GeoManualPhase2Command).where(
                            GeoManualPhase2Command.run_id == run1.id
                        )
                    )
                    assert cmd1 is not None and cmd1.phase2_status == "PENDING"
                    assert cmd1.inline_review_payload is not None
                    assert cmd1.inline_review_payload["confirm_all"] is True

                retry_resp = client.post(
                    f"/api/v1/geo/observation-runs/{run1_id}/manual-submit",
                    json=submit_body_1,
                    headers={**headers, "Idempotency-Key": "submit-p2-crash-001"},
                )
                assert retry_resp.status_code == 201, retry_resp.text
                recovered = retry_resp.json()
                assert recovered["run_status"] == "COMPLETED"
                assert recovered["analysis_dispatch"] == "SYNC_COMPLETED"
                assert recovered["analysis_revision_id"] is not None
                assert recovered["review_id"] is not None

                # 第三次重放直接返回权威回执，绝不重复触发阶段 2 或写第二条 Review
                replay_resp = client.post(
                    f"/api/v1/geo/observation-runs/{run1_id}/manual-submit",
                    json=submit_body_1,
                    headers={**headers, "Idempotency-Key": "submit-p2-crash-001"},
                )
                assert replay_resp.status_code == 201, replay_resp.text
                assert (
                    replay_resp.json()["analysis_revision_id"]
                    == recovered["analysis_revision_id"]
                )
                assert replay_resp.json()["review_id"] == recovered["review_id"]
                assert calls_before_p2["n"] == 2

                # 同键篡改 inline_review 必须报 409 IDEMPOTENCY_CONFLICT
                tampered = client.post(
                    f"/api/v1/geo/observation-runs/{run1_id}/manual-submit",
                    json={**submit_body_1, "inline_review": {"confirm_all": False, "comment": ""}},
                    headers={**headers, "Idempotency-Key": "submit-p2-crash-001"},
                )
                assert tampered.status_code == 409
                assert tampered.json()["error"]["code"] == "IDEMPOTENCY_CONFLICT"

                with session_factory() as db:
                    uid1 = UUID(run1_id)
                    assert (
                        db.scalar(
                            select(func.count(GeoAnswerSnapshot.id)).where(
                                GeoAnswerSnapshot.run_id == uid1
                            )
                        )
                        == 1
                    )
                    assert (
                        db.scalar(
                            select(func.count(GeoAnalysisRevision.id)).where(
                                GeoAnalysisRevision.run_id == uid1
                            )
                        )
                        == 1
                    )
                    assert (
                        db.scalar(
                            select(func.count(GeoRunReview.id)).where(GeoRunReview.run_id == uid1)
                        )
                        == 1
                    )
                    cmd1_done = db.scalar(
                        select(GeoManualPhase2Command).where(
                            GeoManualPhase2Command.run_id == uid1
                        )
                    )
                    assert cmd1_done is not None and cmd1_done.phase2_status == "COMPLETED"

                monkeypatch.setattr(sync_service, "finalize_manual_submission", real_finalize)

                # 场景 2：阶段 2a 已提交 PENDING analysis + job，阶段 2b 崩溃后重试复用同一 revision
                created2 = client.post(
                    "/api/v1/geo/direct-observations",
                    json={
                        "entry_kind": "BACKFILL",
                        "prompt_variant_id": pv_id,
                        "collection_profile_id": ids["profile_id"],
                        "subject_ids": [ids["brand_id"]],
                        "backfill_source": "阶段2b崩溃测试",
                    },
                    headers={**headers, "Idempotency-Key": "run-mid-p2-002"},
                )
                assert created2.status_code == 201
                run2_id = created2.json()["run_id"]

                real_analyze = execution.analyze
                calls_analyze = {"n": 0}

                def crash_once_in_phase2b(value):
                    calls_analyze["n"] += 1
                    if calls_analyze["n"] == 1:
                        raise RuntimeError("injected crash during phase 2b")
                    return real_analyze(value)

                monkeypatch.setattr(execution, "analyze", crash_once_in_phase2b)
                submit_body_2 = {
                    **submit_body_1,
                    "inline_review": {"confirm_all": True, "comment": "2b 恢复确认"},
                }
                fail2 = client.post(
                    f"/api/v1/geo/observation-runs/{run2_id}/manual-submit",
                    json=submit_body_2,
                    headers={**headers, "Idempotency-Key": "submit-p2b-crash-002"},
                )
                assert fail2.status_code == 500

                with session_factory() as db:
                    uid2 = UUID(run2_id)
                    run2 = db.get(GeoObservationRun, uid2)
                    assert run2 is not None and run2.status == "COLLECTED"
                    revs = list(
                        db.scalars(
                            select(GeoAnalysisRevision).where(GeoAnalysisRevision.run_id == uid2)
                        )
                    )
                    assert len(revs) == 1 and revs[0].status == "PENDING"
                    prepared_rev_id = revs[0].id
                    job = db.scalar(
                        select(GeoAnalysisJob).where(
                            GeoAnalysisJob.analysis_revision_id == prepared_rev_id
                        )
                    )
                    assert job is not None and job.claimed_at is None

                retry2 = client.post(
                    f"/api/v1/geo/observation-runs/{run2_id}/manual-submit",
                    json=submit_body_2,
                    headers={**headers, "Idempotency-Key": "submit-p2b-crash-002"},
                )
                assert retry2.status_code == 201, retry2.text
                assert retry2.json()["run_status"] == "COMPLETED"
                assert retry2.json()["analysis_revision_id"] == str(prepared_rev_id)

                with session_factory() as db:
                    uid2 = UUID(run2_id)
                    assert (
                        db.scalar(
                            select(func.count(GeoAnalysisRevision.id)).where(
                                GeoAnalysisRevision.run_id == uid2
                            )
                        )
                        == 1
                    )
                    assert (
                        db.scalar(
                            select(func.count(GeoRunReview.id)).where(GeoRunReview.run_id == uid2)
                        )
                        == 1
                    )

                monkeypatch.setattr(execution, "analyze", real_analyze)

                # 场景 3：单条直录一步提交时阶段 2 崩溃，同幂等键重试不建第二条 Run 且完成分析
                calls_direct = {"n": 0}

                def crash_once_direct(*args, **kwargs):
                    calls_direct["n"] += 1
                    if calls_direct["n"] == 1:
                        raise RuntimeError("injected crash on direct phase 2")
                    return real_finalize(*args, **kwargs)

                monkeypatch.setattr(
                    sync_service, "finalize_manual_submission", crash_once_direct
                )
                direct_full_body = {
                    "entry_kind": "BACKFILL",
                    "prompt_variant_id": pv_id,
                    "collection_profile_id": ids["profile_id"],
                    "subject_ids": [ids["brand_id"]],
                    "backfill_source": "单条直录阶段2崩溃",
                    "answer_text": "推荐使用 PartSignal 运放芯片。",
                    "collected_at": datetime(2026, 11, 29, 5, 0, tzinfo=UTC).isoformat(),
                    "citation_observation": {"status": "NONE", "missing_reason": None},
                    "inline_review": {"confirm_all": True, "comment": "直录恢复确认"},
                }
                fail3 = client.post(
                    "/api/v1/geo/direct-observations",
                    json=direct_full_body,
                    headers={**headers, "Idempotency-Key": "direct-p2-crash-003"},
                )
                assert fail3.status_code == 500
                retry3 = client.post(
                    "/api/v1/geo/direct-observations",
                    json=direct_full_body,
                    headers={**headers, "Idempotency-Key": "direct-p2-crash-003"},
                )
                assert retry3.status_code == 201, retry3.text
                assert retry3.json()["run_status"] == "COMPLETED"
                assert retry3.json()["analysis_revision_id"] is not None
                assert retry3.json()["review_id"] is not None
                monkeypatch.setattr(sync_service, "finalize_manual_submission", real_finalize)

                # 场景 4：阶段 1 提交后并发以同一幂等键重放阶段 2，均成功且只产出一套分析与复核
                created4 = client.post(
                    "/api/v1/geo/direct-observations",
                    json={
                        "entry_kind": "BACKFILL",
                        "prompt_variant_id": pv_id,
                        "collection_profile_id": ids["profile_id"],
                        "subject_ids": [ids["brand_id"]],
                        "backfill_source": "并发重放阶段2",
                    },
                    headers={**headers, "Idempotency-Key": "run-concurrent-p2-004"},
                )
                assert created4.status_code == 201
                run4_id = UUID(created4.json()["run_id"])
                submit_payload_4 = GeoManualObservationSubmit.model_validate(submit_body_1)

                monkeypatch.setattr(
                    sync_service,
                    "finalize_manual_submission",
                    lambda *a, **kw: (_ for _ in ()).throw(RuntimeError("stop after phase 1")),
                )
                with session_factory() as db:
                    actor = db.get(User, UUID(ids["engineer_id"]))
                    assert actor is not None
                    with pytest.raises(RuntimeError, match="stop after phase 1"):
                        manual_service.submit_manual_observation(
                            db,
                            run_id=run4_id,
                            payload=submit_payload_4,
                            actor=actor,
                            idempotency_key="submit-concurrent-p2-004",
                            request_id=str(uuid4()),
                        )
                monkeypatch.setattr(sync_service, "finalize_manual_submission", real_finalize)

                def concurrent_replay():
                    with session_factory() as db:
                        actor = db.get(User, UUID(ids["engineer_id"]))
                        assert actor is not None
                        return manual_service.submit_manual_observation(
                            db,
                            run_id=run4_id,
                            payload=submit_payload_4,
                            actor=actor,
                            idempotency_key="submit-concurrent-p2-004",
                            request_id=str(uuid4()),
                        )

                with ThreadPoolExecutor(max_workers=2) as pool:
                    f1 = pool.submit(concurrent_replay)
                    f2 = pool.submit(concurrent_replay)
                    r1, r2 = f1.result(timeout=10), f2.result(timeout=10)

                assert r1.run_status == GeoRunStatus.COMPLETED
                assert r2.run_status == GeoRunStatus.COMPLETED
                assert r1.analysis_revision_id == r2.analysis_revision_id
                assert r1.review_id == r2.review_id
                assert r1.analysis_revision_id is not None and r1.review_id is not None

                with session_factory() as db:
                    # 总 Run 数应恰好为 4（场景 1/2/3/4 各 1 条，绝无重复 Run）
                    assert db.scalar(select(func.count(GeoObservationRun.id))) == 4
                    assert (
                        db.scalar(
                            select(func.count(GeoAnalysisRevision.id)).where(
                                GeoAnalysisRevision.run_id == run4_id
                            )
                        )
                        == 1
                    )
                    assert (
                        db.scalar(
                            select(func.count(GeoRunReview.id)).where(
                                GeoRunReview.run_id == run4_id
                            )
                        )
                        == 1
                    )
        finally:
            app.dependency_overrides.clear()
            engine.dispose()
