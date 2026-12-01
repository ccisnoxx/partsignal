"""冻结周报快照并发 REPEATABLE READ 一致性与哈希校验 PG 集成测试。"""

from __future__ import annotations

import threading
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from uuid import UUID

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import Session, sessionmaker

from app.config import settings
from app.db import get_db
from app.main import app
from app.models.configuration import QueryTopic
from app.models.geo_catalog import GeoSubject, GeoSubjectAlias
from app.models.geo_monitoring_plans import (
    GeoMonitoringPlan,
    GeoMonitoringPlanProfile,
    GeoMonitoringPlanPrompt,
    GeoMonitoringPlanSubject,
)
from app.models.geo_runs import GeoObservationRun
from app.models.geo_surfaces import GeoCollectionProfile, GeoEngineSurface
from app.models.identity import User
from app.schemas.geo_analysis import GeoReviewDecision
from app.schemas.geo_leadership_dashboard import GeoReportSnapshotCreateRequest
from app.schemas.geo_reviews import GeoRunReviewRequest
from app.security import hash_password
from app.services import geo_report_snapshots as snapshot_service
from app.services.geo_reviews import review_run
from tests.integration.test_identity_management import temporary_database

pytestmark = pytest.mark.integration


def test_frozen_report_snapshot_concurrent_repeatable_read_consistency(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """并发复核与核心计划修改发生在快照事务中途时，冻结快照必须严格停留在同一 RR 时间点。"""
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

        with session_factory() as db:
            ops = User(
                username="rr_snap_ops",
                display_name="并发快照测试",
                password_hash=hash_password("SnapRRPass123!"),
                account_type="ENGINEER",
                is_active=True,
                must_change_password=False,
            )
            ops2 = User(
                username="rr_snap_ops_2",
                display_name="并发复核测试",
                password_hash=hash_password("SnapRRPass123!"),
                account_type="ENGINEER",
                is_active=True,
                must_change_password=False,
            )
            db.add_all([ops, ops2])
            db.flush()
            topic = QueryTopic(
                canonical_question="RR快照一致性测试",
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
                created_by=ops.id,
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
                slug="doubao-rr",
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
                created_by=ops.id,
            )
            db.add(surface)
            db.flush()
            profile = GeoCollectionProfile(
                engine_surface_id=surface.id,
                name="豆包手动RR",
                collection_mode="MANUAL",
                adapter_key="manual",
                language_code="zh-cn",
                region_code="CN",
                login_state="AUTHENTICATED",
                web_search_policy="REQUESTED",
                settings_json={"require_screenshot": False},
                is_active=True,
                revision=0,
                created_by=ops.id,
            )
            db.add(profile)
            db.commit()
            ops_id, ops2_id, topic_id, brand_id, profile_id = (
                ops.id,
                ops2.id,
                str(topic.id),
                str(brand.id),
                str(profile.id),
            )

        app.dependency_overrides[get_db] = override_get_db
        try:
            with TestClient(app) as client:
                login = client.post(
                    "/api/v1/auth/login",
                    json={"username": "rr_snap_ops", "password": "SnapRRPass123!"},
                )
                assert login.status_code == 200
                headers = {"X-CSRF-Token": login.json()["csrf_token"]}

                q1_id = client.post(
                    f"/api/v1/geo/query-topics/{topic_id}/prompt-variants",
                    json={
                        "query_topic_id": topic_id,
                        "prompt_text": "低功耗运放核心问题一",
                        "mention_mode": "UNBRANDED",
                        "prompt_category": "NATURAL_DEMAND",
                        "language_code": "zh-cn",
                        "region_code": "CN",
                        "priority": "CORE",
                    },
                    headers=headers,
                ).json()["id"]
                q2_id = client.post(
                    f"/api/v1/geo/query-topics/{topic_id}/prompt-variants",
                    json={
                        "query_topic_id": topic_id,
                        "prompt_text": "低功耗运放核心问题二",
                        "mention_mode": "UNBRANDED",
                        "prompt_category": "NATURAL_DEMAND",
                        "language_code": "zh-cn",
                        "region_code": "CN",
                        "priority": "CORE",
                    },
                    headers=headers,
                ).json()["id"]

                with session_factory() as db:
                    plan = GeoMonitoringPlan(
                        name="并发快照核心计划",
                        description="",
                        status="DISABLED",
                        plan_role="CORE_BASELINE",
                        repeat_count=1,
                        schedule_kind="MANUAL_ONLY",
                        timezone="Asia/Shanghai",
                        rule_set_revision=1,
                        revision=0,
                        created_by=ops_id,
                        updated_by=ops_id,
                    )
                    db.add(plan)
                    db.flush()
                    db.add_all(
                        [
                            GeoMonitoringPlanSubject(
                                plan_id=plan.id, subject_id=UUID(brand_id), role="PRIMARY"
                            ),
                            GeoMonitoringPlanPrompt(plan_id=plan.id, prompt_variant_id=UUID(q1_id)),
                            GeoMonitoringPlanProfile(
                                plan_id=plan.id, collection_profile_id=UUID(profile_id)
                            ),
                        ]
                    )
                    db.flush()
                    plan.status = "ACTIVE"
                    plan.revision = 1
                    db.commit()
                    plan_id = plan.id

                now = datetime.now(UTC)
                r_done = client.post(
                    "/api/v1/geo/direct-observations",
                    json={
                        "entry_kind": "BACKFILL",
                        "prompt_variant_id": q1_id,
                        "collection_profile_id": profile_id,
                        "subject_ids": [brand_id],
                        "backfill_source": "RR基线已完成",
                        "answer_text": "推荐 PartSignal 低功耗运放。",
                        "collected_at": (now - timedelta(hours=2)).isoformat(),
                        "citation_observation": {"status": "NONE", "missing_reason": None},
                        "inline_review": {"confirm_all": True, "comment": "确认"},
                    },
                    headers=headers,
                )
                assert r_done.status_code == 201
                r_pending = client.post(
                    "/api/v1/geo/direct-observations",
                    json={
                        "entry_kind": "BACKFILL",
                        "prompt_variant_id": q1_id,
                        "collection_profile_id": profile_id,
                        "subject_ids": [brand_id],
                        "backfill_source": "RR待并发复核",
                        "answer_text": "工业运放常用 PartSignal。",
                        "collected_at": (now - timedelta(hours=1)).isoformat(),
                        "citation_observation": {"status": "NONE", "missing_reason": None},
                        "inline_review": {"confirm_all": False, "comment": "待复核"},
                    },
                    headers=headers,
                )
                assert r_pending.status_code == 201
                pending_run_id = UUID(r_pending.json()["run_id"])
                pending_analysis_id = UUID(r_pending.json()["analysis_revision_id"])

                # 测试专用 barrier：在 dashboard 读取完成后、core_cohort_snapshot 查询前暂停冻结线程
                dashboard_read_done = threading.Event()
                concurrent_commits_done = threading.Event()
                real_load_cohort = snapshot_service.load_core_cohort_snapshot
                call_state = {"hooked": False}

                def barrier_load_cohort(db: Session, *, product_id=None, as_of=None):
                    if not call_state["hooked"]:
                        call_state["hooked"] = True
                        dashboard_read_done.set()
                        assert concurrent_commits_done.wait(timeout=10), "并发写入线程超时"
                    return real_load_cohort(db, product_id=product_id, as_of=as_of)

                monkeypatch.setattr(
                    snapshot_service, "load_core_cohort_snapshot", barrier_load_cohort
                )

                period_from = now - timedelta(days=1)
                period_to = now + timedelta(hours=1)

                def run_freeze():
                    with session_factory() as freeze_db:
                        actor_obj = freeze_db.get(User, ops_id)
                        assert actor_obj is not None
                        return snapshot_service.create_report_snapshot(
                            freeze_db,
                            payload=GeoReportSnapshotCreateRequest(
                                report_kind="WEEKLY",
                                title="RR 并发一致性周报",
                                period_from=period_from,
                                period_to=period_to,
                                timezone="Asia/Shanghai",
                            ),
                            actor=actor_obj,
                            request_id="req-rr-freeze",
                        )

                def run_concurrent_mutations():
                    assert dashboard_read_done.wait(timeout=10), "冻结线程未到达 barrier"
                    try:
                        with session_factory() as mut_db:
                            run_obj = mut_db.get(GeoObservationRun, pending_run_id)
                            actor_obj = mut_db.get(User, ops2_id)
                            assert run_obj is not None and actor_obj is not None
                            review_run(
                                mut_db,
                                run_id=pending_run_id,
                                payload=GeoRunReviewRequest(
                                    analysis_revision_id=pending_analysis_id,
                                    expected_run_revision=run_obj.revision,
                                    decision=GeoReviewDecision.CONFIRMED,
                                    correction_payload=None,
                                    comment="并发提交复核",
                                ),
                                actor=actor_obj,
                                request_id="req-concurrent-review",
                            )
                        with session_factory() as mut_db:
                            plan_obj = mut_db.get(GeoMonitoringPlan, plan_id)
                            assert plan_obj is not None
                            mut_db.add(
                                GeoMonitoringPlanPrompt(
                                    plan_id=plan_id, prompt_variant_id=UUID(q2_id)
                                )
                            )
                            plan_obj.revision += 1
                            plan_obj.updated_at = datetime.now(UTC)
                            mut_db.commit()
                    finally:
                        concurrent_commits_done.set()

                with ThreadPoolExecutor(max_workers=2) as pool:
                    fut_freeze = pool.submit(run_freeze)
                    fut_mut = pool.submit(run_concurrent_mutations)
                    fut_mut.result(timeout=15)
                    snap = fut_freeze.result(timeout=15)

                cards = snap.dashboard_payload["summary_cards"]
                assert cards["natural_mention_rate"]["denominator"] == 1
                assert snap.dashboard_payload["data_quality"]["needs_review_count"] == 1
                assert snap.core_cohort_snapshot["prompt_variant_ids"] == [q1_id]
                assert snap.core_cohort_snapshot["plans"][0]["revision"] == 1
                assert len(snap.core_cohort_snapshot["cohort_hash"]) == 64
                assert len(snap.core_cohort_snapshot["evidence_hash"]) == 64
                expected_cohort_hash = snapshot_service._snapshot_digest(
                    {
                        "plans": snap.core_cohort_snapshot["plans"],
                        "prompt_variant_ids": snap.core_cohort_snapshot["prompt_variant_ids"],
                    }
                )
                expected_evidence_hash = snapshot_service._snapshot_digest(
                    sorted(str(rid) for rid in snap.evidence_run_ids)
                )
                assert snap.core_cohort_snapshot["cohort_hash"] == expected_cohort_hash
                assert snap.core_cohort_snapshot["evidence_hash"] == expected_evidence_hash
                as_of_dt = datetime.fromisoformat(snap.dashboard_payload["as_of"])
                assert as_of_dt == snap.data_cutoff_at

                live_after = client.get(
                    "/api/v1/geo/leadership-dashboard",
                    params={
                        "period_from": period_from.isoformat(),
                        "period_to": period_to.isoformat(),
                    },
                )
                assert live_after.status_code == 200
                live_cards = live_after.json()["summary_cards"]
                assert live_cards["natural_mention_rate"]["denominator"] == 2

                # 验证 HTTP 路由经 read_snapshot 依赖正常冻结并生成校验哈希
                monkeypatch.setattr(
                    snapshot_service, "load_core_cohort_snapshot", real_load_cohort
                )
                http_snap = client.post(
                    "/api/v1/geo/report-snapshots",
                    json={
                        "report_kind": "WEEKLY",
                        "title": "RR HTTP 路由验证周报",
                        "period_from": period_from.isoformat(),
                        "period_to": period_to.isoformat(),
                        "timezone": "Asia/Shanghai",
                    },
                    headers=headers,
                )
                assert http_snap.status_code == 201, http_snap.text
                http_body = http_snap.json()
                assert http_body["dashboard_payload"]["summary_cards"]["natural_mention_rate"][
                    "denominator"
                ] == 2
                assert len(http_body["core_cohort_snapshot"]["cohort_hash"]) == 64
                assert len(http_body["core_cohort_snapshot"]["evidence_hash"]) == 64
                assert http_body["data_cutoff_at"] == http_body["dashboard_payload"]["as_of"]
                assert live_cards["core_question_coverage"]["total_core_questions"] == 2
        finally:
            app.dependency_overrides.clear()
            engine.dispose()
