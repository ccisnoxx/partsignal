"""重分析版本复核隔离与单产品领导看板统计口径 PG 集成回归测试。"""

from __future__ import annotations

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
from app.models.geo_analysis import GeoAnalysisRevision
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
from app.schemas.geo_reanalysis import ReanalysisReason
from app.security import hash_password
from app.services import (
    geo_analysis_execution as execution,
)
from app.services import (
    geo_analysis_runs as worker_runs,
)
from app.services import (
    geo_reanalysis as reanalysis_service,
)
from app.services.geo_catalog_normalization import catalog_text_key
from tests.integration.test_identity_management import temporary_database

pytestmark = pytest.mark.integration

_SURFACE_CAPS = {
    "answer_text": True,
    "citations": True,
    "web_search_signal": True,
    "model_version": False,
    "usage": False,
    "cost": False,
}


def test_reanalysis_version_review_isolation_and_review_required_gate(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """验证重分析后不套用旧版本人工复核，且新分析产生 review_required_reasons 时排除出有效样本。"""
    monkeypatch.setattr(settings, "geo_monitoring_enabled", True)
    with temporary_database() as database_url:
        engine = create_engine(database_url)
        session_factory = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)
        monkeypatch.setattr(worker_runs, "SessionLocal", session_factory)
        monkeypatch.setattr(reanalysis_service, "SessionLocal", session_factory)
        monkeypatch.setattr("app.services.geo_analysis_dispatch.SessionLocal", session_factory)

        def override_get_db() -> Session:
            db = session_factory()
            try:
                yield db
            finally:
                db.close()

        with session_factory() as db:
            admin = User(
                username="reanal_admin",
                display_name="重分析管理员",
                password_hash=hash_password("ReanalAdmin123!"),
                account_type="ADMIN",
                is_active=True,
                must_change_password=False,
            )
            db.add(admin)
            db.flush()
            topic = QueryTopic(
                canonical_question="精密运放品牌推荐",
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
                created_by=admin.id,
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
                slug="doubao-reanal",
                surface_kind="CONSUMER_UI",
                provider_brand="CUSTOM",
                compliance_status="APPROVED",
                capabilities=_SURFACE_CAPS,
                is_active=True,
                revision=0,
                created_by=admin.id,
            )
            db.add(surface)
            db.flush()
            profile = GeoCollectionProfile(
                engine_surface_id=surface.id,
                name="豆包手动",
                collection_mode="MANUAL",
                adapter_key="manual",
                language_code="zh-cn",
                region_code="CN",
                login_state="AUTHENTICATED",
                web_search_policy="REQUESTED",
                settings_json={"require_screenshot": False},
                is_active=True,
                revision=0,
                created_by=admin.id,
            )
            db.add(profile)
            db.commit()
            topic_id, brand_id, profile_id = str(topic.id), str(brand.id), str(profile.id)
            admin_id = admin.id

        app.dependency_overrides[get_db] = override_get_db
        try:
            with TestClient(app) as client:
                login = client.post(
                    "/api/v1/auth/login",
                    json={"username": "reanal_admin", "password": "ReanalAdmin123!"},
                )
                assert login.status_code == 200
                headers = {"X-CSRF-Token": login.json()["csrf_token"]}

                pv = client.post(
                    f"/api/v1/geo/query-topics/{topic_id}/prompt-variants",
                    json={
                        "query_topic_id": topic_id,
                        "prompt_text": "工业控制精密运放有哪些推荐？",
                        "mention_mode": "UNBRANDED",
                        "prompt_category": "NATURAL_DEMAND",
                        "language_code": "zh-cn",
                        "region_code": "CN",
                        "priority": "CORE",
                    },
                    headers=headers,
                )
                assert pv.status_code == 201
                pv_id = pv.json()["id"]

                now = datetime.now(UTC)
                period = {
                    "period_from": (now - timedelta(days=2)).isoformat(),
                    "period_to": (now + timedelta(hours=1)).isoformat(),
                }

                # Rev 1：机器判未提及，人工修正为已提及
                r1 = client.post(
                    "/api/v1/geo/direct-observations",
                    json={
                        "entry_kind": "BACKFILL",
                        "prompt_variant_id": pv_id,
                        "collection_profile_id": profile_id,
                        "subject_ids": [brand_id],
                        "backfill_source": "重分析隔离基线",
                        "answer_text": "市场上常见的精密运放厂商较多，建议综合比较温漂与功耗。",
                        "collected_at": (now - timedelta(hours=1)).isoformat(),
                        "citation_observation": {"status": "NONE", "missing_reason": None},
                        "inline_review": {
                            "confirm_all": True,
                            "subject_decisions": [
                                {
                                    "subject_id": brand_id,
                                    "mentioned": True,
                                    "recommendation": "CONSIDERED",
                                }
                            ],
                            "comment": "rev1 人工修正为已提及",
                        },
                    },
                    headers=headers,
                )
                assert r1.status_code == 201, r1.text
                run_id = UUID(r1.json()["run_id"])
                rev1_id = UUID(r1.json()["analysis_revision_id"])

                dash_v1 = client.get("/api/v1/geo/leadership-dashboard", params=period)
                assert dash_v1.status_code == 200
                assert dash_v1.json()["summary_cards"]["natural_mention_rate"]["numerator"] == 1
                assert dash_v1.json()["summary_cards"]["natural_mention_rate"]["denominator"] == 1

                # Rev 2：更新品牌别名词典后重分析（无 review_required_reasons）
                # 验证不会错误套用 rev1 人工修正
                with session_factory() as db:
                    brand_obj = db.get(GeoSubject, UUID(brand_id))
                    assert brand_obj is not None
                    db.add(
                        GeoSubjectAlias(
                            subject_id=brand_obj.id,
                            alias="PartSignal-Rev2",
                            normalized_alias=catalog_text_key("PartSignal-Rev2"),
                            alias_kind="ABBREVIATION",
                            is_active=True,
                        )
                    )
                    brand_obj.revision += 1
                    brand_obj.updated_at = datetime.now(UTC)
                    db.commit()

                with session_factory() as db:
                    run_obj = db.get(GeoObservationRun, run_id)
                    admin_obj = db.get(User, admin_id)
                    assert run_obj is not None and admin_obj is not None
                    rev2_id = reanalysis_service.reanalyze_run(
                        run_id=run_id,
                        expected_revision=run_obj.revision,
                        actor=admin_obj,
                        reason=ReanalysisReason.DICTIONARY_UPDATED,
                        request_id="req-reanal-rev2",
                        sender=lambda _id: None,
                    )
                assert rev2_id != rev1_id
                worker_runs.process_analysis_revision(rev2_id)
                with session_factory() as db:
                    rev2_obj = db.get(GeoAnalysisRevision, rev2_id)
                    run_after_rev2 = db.get(GeoObservationRun, run_id)
                    assert rev2_obj is not None and rev2_obj.status == "COMPLETED"
                    assert (
                        run_after_rev2 is not None
                        and run_after_rev2.current_analysis_revision_id == rev2_id
                    )

                dash_v2 = client.get("/api/v1/geo/leadership-dashboard", params=period)
                assert dash_v2.status_code == 200
                assert dash_v2.json()["summary_cards"]["natural_mention_rate"]["numerator"] == 0
                assert dash_v2.json()["summary_cards"]["natural_mention_rate"]["denominator"] == 1
                ev_v2 = client.get(
                    "/api/v1/geo/leadership-dashboard/evidence",
                    params={"run_id": [str(run_id)]},
                )
                assert ev_v2.status_code == 200
                assert ev_v2.json()["items"][0]["mentioned_brand"] is False
                assert ev_v2.json()["items"][0]["status"] == "COMPLETED"

                # Rev 3：重分析产出 review_required_reasons 且未复核 -> 排除出有效样本并显示待判断
                real_analyze = execution.analyze

                def analyze_requiring_review(value):
                    res = real_analyze(value)
                    object.__setattr__(
                        res,
                        "review_required_reasons",
                        tuple(dict.fromkeys([*res.review_required_reasons, "AMBIGUOUS_MATCH"])),
                    )
                    return res

                monkeypatch.setattr(execution, "analyze", analyze_requiring_review)
                with session_factory() as db:
                    brand_obj = db.get(GeoSubject, UUID(brand_id))
                    assert brand_obj is not None
                    db.add(
                        GeoSubjectAlias(
                            subject_id=brand_obj.id,
                            alias="PartSignal-Rev3",
                            normalized_alias=catalog_text_key("PartSignal-Rev3"),
                            alias_kind="ABBREVIATION",
                            is_active=True,
                        )
                    )
                    brand_obj.revision += 1
                    brand_obj.updated_at = datetime.now(UTC)
                    db.commit()

                with session_factory() as db:
                    run_obj = db.get(GeoObservationRun, run_id)
                    admin_obj = db.get(User, admin_id)
                    assert run_obj is not None and admin_obj is not None
                    rev3_id = reanalysis_service.reanalyze_run(
                        run_id=run_id,
                        expected_revision=run_obj.revision,
                        actor=admin_obj,
                        reason=ReanalysisReason.DICTIONARY_UPDATED,
                        request_id="req-reanal-rev3",
                        sender=lambda _id: None,
                    )
                assert rev3_id != rev2_id
                worker_runs.process_analysis_revision(rev3_id)
                monkeypatch.setattr(execution, "analyze", real_analyze)
                with session_factory() as db:
                    rev3_obj = db.get(GeoAnalysisRevision, rev3_id)
                    run_after_rev3 = db.get(GeoObservationRun, run_id)
                    assert rev3_obj is not None and rev3_obj.status == "COMPLETED"
                    assert (
                        run_after_rev3 is not None
                        and run_after_rev3.current_analysis_revision_id == rev3_id
                    )

                dash_v3 = client.get("/api/v1/geo/leadership-dashboard", params=period)
                assert dash_v3.status_code == 200
                d3 = dash_v3.json()
                assert d3["summary_cards"]["natural_mention_rate"]["denominator"] == 0
                assert d3["data_quality"]["completed_valid_count"] == 0
                assert d3["data_quality"]["needs_review_count"] == 1
                assert d3["platform_comparisons"][0]["needs_review_count"] == 1
                cell_status = d3["question_platform_matrix"][0]["cells"][0]["cell_status"]
                assert cell_status == "NEEDS_REVIEW"
                ev_v3 = client.get(
                    "/api/v1/geo/leadership-dashboard/evidence",
                    params={"run_id": [str(run_id)]},
                )
                assert ev_v3.status_code == 200
                assert ev_v3.json()["items"][0]["status"] == "NEEDS_REVIEW"

                # 为 rev3 提交人工复核后恢复有效样本
                with session_factory() as db:
                    run_rev = db.get(GeoObservationRun, run_id).revision  # type: ignore[union-attr]
                review_resp = client.post(
                    f"/api/v1/geo/observation-runs/{run_id}/review",
                    json={
                        "analysis_revision_id": str(rev3_id),
                        "expected_run_revision": run_rev,
                        "decision": "CONFIRMED",
                        "correction_payload": None,
                        "comment": "确认 rev3 分析结果",
                    },
                    headers=headers,
                )
                assert review_resp.status_code == 201, review_resp.text
                dash_after = client.get("/api/v1/geo/leadership-dashboard", params=period)
                assert dash_after.status_code == 200
                after_nat = dash_after.json()["summary_cards"]["natural_mention_rate"]
                assert after_nat["denominator"] == 1
                assert dash_after.json()["data_quality"]["needs_review_count"] == 0
        finally:
            app.dependency_overrides.clear()
            engine.dispose()


def test_single_product_dashboard_scopes_population_citations_recommendations_and_matrix(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """验证单产品视角严格同源分母、专属产品引用/推荐、核心问题覆盖与矩阵 UNMONITORED 区分。"""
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
                username="prod_scope_ops",
                display_name="单产品口径测试",
                password_hash=hash_password("ProdScope12345!"),
                account_type="ENGINEER",
                is_active=True,
                must_change_password=False,
            )
            db.add(ops)
            db.flush()
            topic = QueryTopic(
                canonical_question="工业模拟芯片选型",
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
            s_doubao = GeoEngineSurface(
                name="豆包",
                slug="doubao-prod",
                surface_kind="CONSUMER_UI",
                provider_brand="CUSTOM",
                compliance_status="APPROVED",
                capabilities=_SURFACE_CAPS,
                is_active=True,
                revision=0,
                created_by=ops.id,
            )
            s_kimi = GeoEngineSurface(
                name="Kimi",
                slug="kimi-prod",
                surface_kind="CONSUMER_UI",
                provider_brand="CUSTOM",
                compliance_status="APPROVED",
                capabilities=_SURFACE_CAPS,
                is_active=True,
                revision=0,
                created_by=ops.id,
            )
            db.add_all([s_doubao, s_kimi])
            db.flush()
            p_doubao = GeoCollectionProfile(
                engine_surface_id=s_doubao.id,
                name="豆包手动",
                collection_mode="MANUAL",
                adapter_key="manual",
                language_code="zh-cn",
                region_code="CN",
                login_state="AUTHENTICATED",
                web_search_policy="REQUIRED",
                settings_json={"require_screenshot": False},
                is_active=True,
                revision=0,
                created_by=ops.id,
            )
            p_kimi = GeoCollectionProfile(
                engine_surface_id=s_kimi.id,
                name="Kimi 手动",
                collection_mode="MANUAL",
                adapter_key="manual",
                language_code="zh-cn",
                region_code="CN",
                login_state="AUTHENTICATED",
                web_search_policy="REQUIRED",
                settings_json={"require_screenshot": False},
                is_active=True,
                revision=0,
                created_by=ops.id,
            )
            db.add_all([p_doubao, p_kimi])
            db.commit()
            ops_id = ops.id
            topic_id, brand_id = str(topic.id), str(brand.id)
            p_doubao_id, p_kimi_id = str(p_doubao.id), str(p_kimi.id)
            s_doubao_id, s_kimi_id = str(s_doubao.id), str(s_kimi.id)

        app.dependency_overrides[get_db] = override_get_db
        try:
            with TestClient(app) as client:
                login = client.post(
                    "/api/v1/auth/login",
                    json={"username": "prod_scope_ops", "password": "ProdScope12345!"},
                )
                assert login.status_code == 200
                headers = {"X-CSRF-Token": login.json()["csrf_token"]}

                prod_a = client.post(
                    "/api/v1/products",
                    json={"part_number": "PS-OPA100", "brand": "PartSignal", "category": "运放"},
                    headers=headers,
                ).json()
                prod_b = client.post(
                    "/api/v1/products",
                    json={"part_number": "PS-ADC200", "brand": "PartSignal", "category": "ADC"},
                    headers=headers,
                ).json()
                prod_a_id, prod_b_id = prod_a["id"], prod_b["id"]

                url_a = "https://docs.partsignal.com/opa100-guide"
                url_b = "https://docs.partsignal.com/adc200-guide"
                for pid, title, url in (
                    (prod_a_id, "PS-OPA100 应用指南", url_a),
                    (prod_b_id, "PS-ADC200 应用指南", url_b),
                ):
                    art = client.post(
                        "/api/v1/articles",
                        json={
                            "product_id": pid,
                            "title": title,
                            "body_markdown": f"# {title}",
                            "origin_type": "HUMAN",
                        },
                        headers=headers,
                    ).json()
                    pub = client.post(
                        f"/api/v1/articles/{art['id']}/publications",
                        json={
                            "platform_name": "官网",
                            "actual_title": title,
                            "final_url": url,
                            "published_at": datetime.now(UTC).isoformat(),
                        },
                        headers=headers,
                    )
                    assert pub.status_code == 201

                q1 = client.post(
                    f"/api/v1/geo/query-topics/{topic_id}/prompt-variants",
                    json={
                        "query_topic_id": topic_id,
                        "prompt_text": "低功耗精密运放有哪些国产型号？",
                        "mention_mode": "UNBRANDED",
                        "prompt_category": "NATURAL_DEMAND",
                        "language_code": "zh-cn",
                        "region_code": "CN",
                        "priority": "CORE",
                    },
                    headers=headers,
                ).json()["id"]
                q2 = client.post(
                    f"/api/v1/geo/query-topics/{topic_id}/prompt-variants",
                    json={
                        "query_topic_id": topic_id,
                        "prompt_text": "24位高速ADC芯片推荐哪些型号？",
                        "mention_mode": "UNBRANDED",
                        "prompt_category": "NATURAL_DEMAND",
                        "language_code": "zh-cn",
                        "region_code": "CN",
                        "priority": "CORE",
                    },
                    headers=headers,
                ).json()["id"]

                with session_factory() as db:
                    sub_a = GeoSubject(
                        subject_type="OWN_PRODUCT",
                        product_id=UUID(prod_a_id),
                        parent_subject_id=UUID(brand_id),
                        parent_subject_type="OWN_BRAND",
                        canonical_name=None,
                        normalized_name=None,
                        display_name=None,
                        is_active=True,
                        revision=0,
                        created_by=ops_id,
                    )
                    sub_b = GeoSubject(
                        subject_type="OWN_PRODUCT",
                        product_id=UUID(prod_b_id),
                        parent_subject_id=UUID(brand_id),
                        parent_subject_type="OWN_BRAND",
                        canonical_name=None,
                        normalized_name=None,
                        display_name=None,
                        is_active=True,
                        revision=0,
                        created_by=ops_id,
                    )
                    db.add_all([sub_a, sub_b])
                    db.flush()
                    db.add_all(
                        [
                            GeoSubjectAlias(
                                subject_id=sub_a.id,
                                alias="PS-OPA100",
                                normalized_alias=catalog_text_key("PS-OPA100"),
                                alias_kind="PART_NUMBER",
                                is_active=True,
                            ),
                            GeoSubjectAlias(
                                subject_id=sub_b.id,
                                alias="PS-ADC200",
                                normalized_alias=catalog_text_key("PS-ADC200"),
                                alias_kind="PART_NUMBER",
                                is_active=True,
                            ),
                        ]
                    )
                    plan_a = GeoMonitoringPlan(
                        name="产品A核心计划",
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
                    plan_b = GeoMonitoringPlan(
                        name="产品B核心计划",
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
                    db.add_all([plan_a, plan_b])
                    db.flush()
                    db.add_all(
                        [
                            GeoMonitoringPlanSubject(
                                plan_id=plan_a.id, subject_id=sub_a.id, role="PRIMARY"
                            ),
                            GeoMonitoringPlanPrompt(plan_id=plan_a.id, prompt_variant_id=UUID(q1)),
                            GeoMonitoringPlanProfile(
                                plan_id=plan_a.id, collection_profile_id=UUID(p_doubao_id)
                            ),
                            GeoMonitoringPlanSubject(
                                plan_id=plan_b.id, subject_id=sub_b.id, role="PRIMARY"
                            ),
                            GeoMonitoringPlanPrompt(plan_id=plan_b.id, prompt_variant_id=UUID(q2)),
                            GeoMonitoringPlanProfile(
                                plan_id=plan_b.id, collection_profile_id=UUID(p_doubao_id)
                            ),
                        ]
                    )
                    db.flush()
                    plan_a.status = "ACTIVE"
                    plan_a.revision = 1
                    plan_b.status = "ACTIVE"
                    plan_b.revision = 1
                    db.commit()
                    sub_a_id, sub_b_id = str(sub_a.id), str(sub_b.id)

                now = datetime.now(UTC)
                # Run 1（豆包, Q1, 监测 A）：命中 A + 推荐 A，仅引产品 B 文章
                run1 = client.post(
                    "/api/v1/geo/direct-observations",
                    json={
                        "entry_kind": "BACKFILL",
                        "prompt_variant_id": q1,
                        "collection_profile_id": p_doubao_id,
                        "subject_ids": [brand_id, sub_a_id],
                        "backfill_source": "A命中但引B文章",
                        "answer_text": f"首选推荐 PartSignal PS-OPA100，参考 {url_b}",
                        "collected_at": (now - timedelta(hours=4)).isoformat(),
                        "citations": [{"original_url": url_b, "title": "ADC指南"}],
                        "citation_observation": {"status": "COMPLETE", "missing_reason": None},
                        "inline_review": {
                            "confirm_all": True,
                            "subject_decisions": [
                                {
                                    "subject_id": sub_a_id,
                                    "mentioned": True,
                                    "recommendation": "RECOMMENDED",
                                    "rank": 1,
                                }
                            ],
                            "comment": "确认A命中推荐",
                        },
                    },
                    headers=headers,
                )
                assert run1.status_code == 201, run1.text
                run1_id = run1.json()["run_id"]

                # Run 2（豆包, Q2, 仅监测 B）：不得进入 A 分母/分子
                run2 = client.post(
                    "/api/v1/geo/direct-observations",
                    json={
                        "entry_kind": "BACKFILL",
                        "prompt_variant_id": q2,
                        "collection_profile_id": p_doubao_id,
                        "subject_ids": [brand_id, sub_b_id],
                        "backfill_source": "仅监测B",
                        "answer_text": f"24位ADC推荐 PartSignal PS-ADC200，详见 {url_b}",
                        "collected_at": (now - timedelta(hours=3)).isoformat(),
                        "citations": [{"original_url": url_b, "title": "ADC指南"}],
                        "citation_observation": {"status": "COMPLETE", "missing_reason": None},
                        "inline_review": {
                            "confirm_all": True,
                            "subject_decisions": [
                                {
                                    "subject_id": sub_b_id,
                                    "mentioned": True,
                                    "recommendation": "RECOMMENDED",
                                    "rank": 1,
                                }
                            ],
                            "comment": "确认B命中推荐",
                        },
                    },
                    headers=headers,
                )
                assert run2.status_code == 201, run2.text

                # Run 3（Kimi, Q1, 监测 A）：未提及 A，但引用了产品 A 文章
                run3 = client.post(
                    "/api/v1/geo/direct-observations",
                    json={
                        "entry_kind": "BACKFILL",
                        "prompt_variant_id": q1,
                        "collection_profile_id": p_kimi_id,
                        "subject_ids": [brand_id, sub_a_id],
                        "backfill_source": "A未提及但引A文章",
                        "answer_text": f"低功耗运放选型可参考工程白皮书 {url_a}",
                        "collected_at": (now - timedelta(hours=2)).isoformat(),
                        "citations": [{"original_url": url_a, "title": "OPA指南"}],
                        "citation_observation": {"status": "COMPLETE", "missing_reason": None},
                        "inline_review": {"confirm_all": True, "comment": "确认A未提及"},
                    },
                    headers=headers,
                )
                assert run3.status_code == 201, run3.text
                run3_id = run3.json()["run_id"]

                period = {
                    "period_from": (now - timedelta(days=1)).isoformat(),
                    "period_to": (now + timedelta(hours=1)).isoformat(),
                }
                resp_a = client.get(
                    "/api/v1/geo/leadership-dashboard",
                    params={**period, "product_id": prod_a_id},
                )
                assert resp_a.status_code == 200, resp_a.text
                da = resp_a.json()
                cards_a = da["summary_cards"]
                assert cards_a["perspective"] == "SINGLE_PRODUCT"
                assert cards_a["natural_mention_rate"]["denominator"] == 2
                assert cards_a["natural_mention_rate"]["numerator"] == 1
                assert cards_a["article_citation_hit_rate"]["denominator"] == 2
                assert cards_a["article_citation_hit_rate"]["numerator"] == 1
                assert cards_a["recommendation_rate"]["denominator"] == 2
                assert cards_a["recommendation_rate"]["numerator"] == 1
                assert cards_a["core_question_coverage"]["total_core_questions"] == 1
                assert cards_a["core_question_coverage"]["sampled_questions"] == 1
                assert cards_a["core_question_coverage"]["hit_questions"] == 1
                assert set(da["evidence_run_ids"]) == {run1_id, run3_id}

                matrix_by_q = {
                    row["prompt_variant_id"]: row for row in da["question_platform_matrix"]
                }
                q1_cells = {c["surface_id"]: c for c in matrix_by_q[q1]["cells"]}
                q2_cells = {c["surface_id"]: c for c in matrix_by_q[q2]["cells"]}
                assert q1_cells[s_doubao_id]["cell_status"] == "HIT"
                assert q1_cells[s_doubao_id]["citation_hit_count"] == 0
                assert q1_cells[s_kimi_id]["cell_status"] == "MISSED"
                assert q1_cells[s_kimi_id]["citation_hit_count"] == 1
                assert q2_cells[s_doubao_id]["cell_status"] == "UNMONITORED"
                assert q2_cells[s_doubao_id]["valid_count"] == 0
                assert q2_cells[s_doubao_id]["run_ids"] == []
                assert q2_cells[s_kimi_id]["cell_status"] == "UNSAMPLED"

                resp_co = client.get("/api/v1/geo/leadership-dashboard", params=period)
                assert resp_co.status_code == 200
                co_cards = resp_co.json()["summary_cards"]
                assert co_cards["natural_mention_rate"]["denominator"] == 3
                assert co_cards["article_citation_hit_rate"]["numerator"] == 3
        finally:
            app.dependency_overrides.clear()
            engine.dispose()
