"""真实 PostgreSQL 集成测试：0088 历史核心问题队列版本化与快照/证据列表真实总数。"""

from __future__ import annotations

import os
import subprocess
import sys
from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, select, text
from sqlalchemy.exc import DBAPIError
from sqlalchemy.orm import Session, sessionmaker

from app.config import settings
from app.db import get_db
from app.main import app
from app.models.configuration import QueryTopic
from app.models.geo_catalog import GeoSubject, GeoSubjectAlias
from app.models.geo_monitoring_plans import GeoMonitoringPlanRevision
from app.models.geo_surfaces import GeoCollectionProfile, GeoEngineSurface
from app.models.identity import User
from app.security import hash_password
from tests.integration.test_identity_management import temporary_database


@pytest.mark.integration
def test_0088_geo_historical_cohort_and_real_totals(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(settings, "geo_monitoring_enabled", True)
    backend_dir = Path(__file__).resolve().parents[2]
    with temporary_database() as database_url:
        downgrade = subprocess.run(
            [sys.executable, "-m", "alembic", "downgrade", "0087_auth_login_attempts"],
            cwd=backend_dir,
            env={**os.environ, "DATABASE_URL": database_url},
            capture_output=True,
            text=True,
            check=False,
        )
        assert downgrade.returncode != 0
        assert "is forbidden" in downgrade.stderr

        engine = create_engine(database_url)
        session_factory = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)

        def override_get_db() -> Session:
            db = session_factory()
            try:
                yield db
            finally:
                db.close()

        with session_factory() as db:
            admin = User(
                username="admin_0088",
                display_name="管理员0088",
                password_hash=hash_password("AdminPass12345!"),
                account_type="ADMIN",
                is_active=True,
                must_change_password=False,
            )
            db.add(admin)
            db.flush()
            topic = QueryTopic(
                canonical_question="低噪声 LDO 选型",
                intent_type="PRODUCT",
                variants=[],
                revision=0,
            )
            db.add(topic)
            db.flush()
            brand_sub = GeoSubject(
                subject_type="OWN_BRAND",
                canonical_name="PartSignal",
                normalized_name="partsignal",
                display_name="PartSignal",
                is_active=True,
                revision=0,
                created_by=admin.id,
            )
            db.add(brand_sub)
            db.flush()
            db.add(
                GeoSubjectAlias(
                    subject_id=brand_sub.id,
                    alias="PartSignal",
                    normalized_alias="partsignal",
                    alias_kind="NAME",
                    is_active=True,
                )
            )
            surface = GeoEngineSurface(
                name="豆包B3",
                slug="doubao-b3",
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
                created_by=admin.id,
            )
            db.add(surface)
            db.flush()
            profile = GeoCollectionProfile(
                engine_surface_id=surface.id,
                name="豆包网页端B3",
                collection_mode="MANUAL",
                adapter_key="manual",
                language_code="zh-cn",
                region_code="CN",
                login_state="AUTHENTICATED",
                web_search_policy="REQUIRED",
                settings_json={"require_screenshot": False},
                is_active=True,
                revision=0,
                created_by=admin.id,
            )
            db.add(profile)
            db.commit()
            topic_id = str(topic.id)
            brand_sub_id = str(brand_sub.id)
            profile_id = str(profile.id)

        app.dependency_overrides[get_db] = override_get_db
        try:
            with TestClient(app) as client:
                login_ok = client.post(
                    "/api/v1/auth/login",
                    json={"username": "admin_0088", "password": "AdminPass12345!"},
                )
                assert login_ok.status_code == 200
                csrf_headers = {"X-CSRF-Token": login_ok.json()["csrf_token"]}

                pv1 = client.post(
                    f"/api/v1/geo/query-topics/{topic_id}/prompt-variants",
                    json={
                        "query_topic_id": topic_id,
                        "prompt_text": "工业级低噪声 LDO 芯片推荐？",
                        "mention_mode": "UNBRANDED",
                        "prompt_category": "NATURAL_DEMAND",
                        "language_code": "zh-cn",
                        "region_code": "CN",
                        "priority": "CORE",
                    },
                    headers=csrf_headers,
                )
                assert pv1.status_code == 201
                pv1_id = pv1.json()["id"]

                pv2 = client.post(
                    f"/api/v1/geo/query-topics/{topic_id}/prompt-variants",
                    json={
                        "query_topic_id": topic_id,
                        "prompt_text": "电池供电传感器的超低功耗 LDO 选型？",
                        "mention_mode": "UNBRANDED",
                        "prompt_category": "NATURAL_DEMAND",
                        "language_code": "zh-cn",
                        "region_code": "CN",
                        "priority": "CORE",
                    },
                    headers=csrf_headers,
                )
                assert pv2.status_code == 201
                pv2_id = pv2.json()["id"]

                # 创建并激活 1 题核心计划
                plan_resp = client.post(
                    "/api/v1/geo/monitoring-plans",
                    json={
                        "name": "B3 核心基线计划",
                        "description": "历史版本化验证",
                        "plan_role": "CORE_BASELINE",
                        "repeat_count": 1,
                        "schedule_kind": "MANUAL_ONLY",
                        "timezone": "Asia/Shanghai",
                        "rule_set_revision": 1,
                        "subjects": [{"subject_id": brand_sub_id, "role": "PRIMARY"}],
                        "prompt_variant_ids": [pv1_id],
                        "collection_profile_ids": [profile_id],
                    },
                    headers=csrf_headers,
                )
                assert plan_resp.status_code == 201
                plan_id = plan_resp.json()["id"]
                plan_rev = plan_resp.json()["revision"]

                act_resp = client.post(
                    f"/api/v1/geo/monitoring-plans/{plan_id}/activate",
                    json={"expected_revision": plan_rev},
                    headers=csrf_headers,
                )
                assert act_resp.status_code == 200
                plan_rev = act_resp.json()["revision"]

                # 验证不可变触发器并写入 10 天前生效的历史基线版本
                with session_factory() as db:
                    revs = list(
                        db.scalars(
                            select(GeoMonitoringPlanRevision).order_by(
                                GeoMonitoringPlanRevision.plan_revision.asc()
                            )
                        )
                    )
                    assert len(revs) == 2
                    with pytest.raises(DBAPIError):
                        db.execute(
                            text(
                                "UPDATE geo_monitoring_plan_revisions SET name = 'tampered' "
                                "WHERE id = :id"
                            ),
                            {"id": revs[-1].id},
                        )
                    db.rollback()
                    hist_effective = datetime.now(UTC) - timedelta(days=10)
                    db.add(
                        GeoMonitoringPlanRevision(
                            plan_id=revs[-1].plan_id,
                            plan_revision=1,
                            name=revs[-1].name,
                            plan_role="CORE_BASELINE",
                            status="ACTIVE",
                            product_ids=[],
                            natural_prompt_variant_ids=[revs[-1].natural_prompt_variant_ids[0]],
                            effective_from=hist_effective,
                        )
                    )
                    db.commit()

                # 在历史窗口 [now-9d, now-7d) 内录入 2 条直接观测（命中 pv1）
                hist_from = datetime.now(UTC) - timedelta(days=9)
                hist_to = datetime.now(UTC) - timedelta(days=7)
                for offset_h in (1, 2):
                    obs = client.post(
                        "/api/v1/geo/direct-observations",
                        json={
                            "entry_kind": "BACKFILL",
                            "prompt_variant_id": pv1_id,
                            "collection_profile_id": profile_id,
                            "subject_ids": [brand_sub_id],
                            "collected_at": (hist_from + timedelta(hours=offset_h)).isoformat(),
                            "answer_text": "推荐 PartSignal 低噪声 LDO 方案。",
                            "citation_observation": {"status": "NONE", "missing_reason": None},
                            "backfill_source": "batch3-history",
                            "inline_review": {"confirm_all": True, "comment": "确认"},
                        },
                        headers=csrf_headers,
                    )
                    assert obs.status_code == 201, obs.text

                # 当前时刻把核心计划扩充至 2 题
                upd_resp = client.patch(
                    f"/api/v1/geo/monitoring-plans/{plan_id}",
                    json={
                        "expected_revision": plan_rev,
                        "name": "B3 核心基线计划",
                        "description": "扩充至 2 题",
                        "plan_role": "CORE_BASELINE",
                        "repeat_count": 1,
                        "schedule_kind": "MANUAL_ONLY",
                        "timezone": "Asia/Shanghai",
                        "rule_set_revision": 1,
                        "subjects": [{"subject_id": brand_sub_id, "role": "PRIMARY"}],
                        "prompt_variant_ids": [pv1_id, pv2_id],
                        "collection_profile_ids": [profile_id],
                    },
                    headers=csrf_headers,
                )
                assert upd_resp.status_code == 200

                # 查询历史窗口：仍按期末历史 1 题队列计算（1/1 = 100%），并给出队列漂移警告
                hist_dash = client.get(
                    "/api/v1/geo/leadership-dashboard",
                    params={
                        "period_from": hist_from.isoformat(),
                        "period_to": hist_to.isoformat(),
                    },
                )
                assert hist_dash.status_code == 200
                hist_cov = hist_dash.json()["summary_cards"]["core_question_coverage"]
                assert hist_cov["total_core_questions"] == 1
                assert hist_cov["hit_questions"] == 1
                assert hist_cov["coverage_rate"] == 1.0
                assert any(
                    "历史 1 题，当前最新 2 题" in warning
                    for warning in hist_dash.json()["comparability_warnings"]
                )

                # 查询当前窗口：按最新 2 题队列统计
                cur_from = datetime.now(UTC) - timedelta(hours=1)
                cur_to = datetime.now(UTC) + timedelta(hours=1)
                cur_dash = client.get(
                    "/api/v1/geo/leadership-dashboard",
                    params={
                        "period_from": cur_from.isoformat(),
                        "period_to": cur_to.isoformat(),
                    },
                )
                assert cur_dash.status_code == 200
                assert (
                    cur_dash.json()["summary_cards"]["core_question_coverage"][
                        "total_core_questions"
                    ]
                    == 2
                )

                # 下钻证据列表 limit=1 时 total 返回真实总数 2
                ev_list = client.get(
                    "/api/v1/geo/leadership-dashboard/evidence",
                    params={
                        "period_from": hist_from.isoformat(),
                        "period_to": hist_to.isoformat(),
                        "limit": 1,
                    },
                )
                assert ev_list.status_code == 200
                assert len(ev_list.json()["items"]) == 1
                assert ev_list.json()["total"] == 2

                # 冻结 2 份快照，验证 limit=1 时 total 返回真实总数 2 且历史队列一致
                for idx in (1, 2):
                    snap_resp = client.post(
                        "/api/v1/geo/report-snapshots",
                        json={
                            "report_kind": "CUSTOM",
                            "title": f"B3 快照 {idx}",
                            "period_from": hist_from.isoformat(),
                            "period_to": hist_to.isoformat(),
                        },
                        headers=csrf_headers,
                    )
                    assert snap_resp.status_code == 201
                    assert len(snap_resp.json()["core_cohort_snapshot"]["prompt_variant_ids"]) == 1

                snaps_list = client.get("/api/v1/geo/report-snapshots", params={"limit": 1})
                assert snaps_list.status_code == 200
                assert len(snaps_list.json()["items"]) == 1
                assert snaps_list.json()["total"] == 2
        finally:
            app.dependency_overrides.clear()
            engine.dispose()
