"""P0/P1 PG17 集成测试：未确认不写 GeoRunReview、直录幂等键防重与上海时区自然日看板/快照。"""

from __future__ import annotations

from datetime import UTC, datetime
from uuid import UUID

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, func, select
from sqlalchemy.orm import Session, sessionmaker

from app.config import settings
from app.db import get_db
from app.main import app
from app.models.configuration import QueryTopic
from app.models.geo_analysis import GeoRunReview
from app.models.geo_catalog import GeoSubject, GeoSubjectAlias
from app.models.geo_runs import GeoObservationRun
from app.models.geo_surfaces import GeoCollectionProfile, GeoEngineSurface
from app.models.identity import User
from app.security import hash_password
from tests.integration.test_identity_management import temporary_database


@pytest.mark.integration
def test_p0_p1_unconfirmed_review_direct_idempotency_and_shanghai_dates(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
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
            engineer = User(
                username="ops_p0p1",
                display_name="运营测试",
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
            profile_no_ss = GeoCollectionProfile(
                engine_surface_id=surface.id,
                name="豆包免截图测试",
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
            profile_req_ss = GeoCollectionProfile(
                engine_surface_id=surface.id,
                name="豆包强制截图",
                collection_mode="MANUAL",
                adapter_key="manual",
                language_code="zh-cn",
                region_code="CN",
                login_state="AUTHENTICATED",
                web_search_policy="REQUIRED",
                settings_json={"require_screenshot": True},
                is_active=True,
                revision=0,
                created_by=engineer.id,
            )
            db.add_all([profile_no_ss, profile_req_ss])
            db.commit()

            topic_id = str(topic.id)
            brand_id = str(brand.id)
            profile_no_ss_id = str(profile_no_ss.id)
            profile_req_ss_id = str(profile_req_ss.id)

        app.dependency_overrides[get_db] = override_get_db
        try:
            with TestClient(app) as client:
                login = client.post(
                    "/api/v1/auth/login",
                    json={"username": "ops_p0p1", "password": "OpsPass12345!"},
                )
                assert login.status_code == 200
                headers = {"X-CSRF-Token": login.json()["csrf_token"]}

                # 1. checklist profiles 暴露 require_screenshot
                cl = client.get("/api/v1/geo/daily-checklist")
                assert cl.status_code == 200
                by_pid = {p["id"]: p for p in cl.json()["profiles"]}
                assert by_pid[profile_req_ss_id]["require_screenshot"] is True
                assert by_pid[profile_no_ss_id]["require_screenshot"] is False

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
                pv_id = pv.json()["id"]

                # 2. 两阶段直录带 Idempotency-Key 重试不创建第二条 Run；变更配置返回 409
                direct_body = {
                    "entry_kind": "BACKFILL",
                    "prompt_variant_id": pv_id,
                    "collection_profile_id": profile_no_ss_id,
                    "subject_ids": [brand_id],
                    "backfill_source": "企微历史截图",
                }
                d1 = client.post(
                    "/api/v1/geo/direct-observations",
                    json=direct_body,
                    headers={**headers, "Idempotency-Key": "direct-idem-key-001"},
                )
                assert d1.status_code == 201, d1.text
                d2 = client.post(
                    "/api/v1/geo/direct-observations",
                    json=direct_body,
                    headers={**headers, "Idempotency-Key": "direct-idem-key-001"},
                )
                assert d2.status_code == 201, d2.text
                assert d2.json()["run_id"] == d1.json()["run_id"]

                conflict = client.post(
                    "/api/v1/geo/direct-observations",
                    json={**direct_body, "backfill_source": "另一个来源"},
                    headers={**headers, "Idempotency-Key": "direct-idem-key-001"},
                )
                assert conflict.status_code == 409
                assert conflict.json()["error"]["code"] == "IDEMPOTENCY_CONFLICT"

                run_unconfirmed_id = d1.json()["run_id"]

                # 3. confirm_all=False 提交后进入 NEEDS_REVIEW 且绝不伪造 GeoRunReview
                sub_unconfirmed = client.post(
                    f"/api/v1/geo/observation-runs/{run_unconfirmed_id}/manual-submit",
                    json={
                        "expected_draft_revision": 0,
                        "answer_text": "推荐关注 PartSignal 运放。",
                        "answer_format": "TEXT",
                        "citation_observation": {"status": "NONE", "missing_reason": None},
                        "collected_at": "2026-11-29T00:30:00+08:00",
                        "inline_review": {"confirm_all": False, "comment": ""},
                    },
                    headers={**headers, "Idempotency-Key": "submit-unconfirmed-001"},
                )
                assert sub_unconfirmed.status_code == 201, sub_unconfirmed.text
                assert sub_unconfirmed.json()["run_status"] == "NEEDS_REVIEW"
                assert sub_unconfirmed.json()["review_id"] is None

                with session_factory() as db:
                    review_cnt = db.scalar(
                        select(func.count(GeoRunReview.id)).where(
                            GeoRunReview.run_id == UUID(run_unconfirmed_id)
                        )
                    )
                    assert review_cnt == 0

                # 未确认记录不进入领导看板有效分母
                dash_unconfirmed = client.get(
                    "/api/v1/geo/leadership-dashboard",
                    params={
                        "period_from_date": "2026-11-29",
                        "period_to_date": "2026-11-29",
                        "timezone": "Asia/Shanghai",
                    },
                )
                assert dash_unconfirmed.status_code == 200
                assert (
                    dash_unconfirmed.json()["summary_cards"]["natural_mention_rate"]["denominator"]
                    == 0
                )
                assert dash_unconfirmed.json()["data_quality"]["needs_review_count"] == 1

                # 4. 北京时间 2026-11-29 00:30+08:00（UTC 2026-11-28 16:30Z）显式确认记录
                confirmed_res = client.post(
                    "/api/v1/geo/direct-observations",
                    json={
                        "entry_kind": "BACKFILL",
                        "prompt_variant_id": pv_id,
                        "collection_profile_id": profile_no_ss_id,
                        "subject_ids": [brand_id],
                        "backfill_source": "11月29日凌晨采样",
                        "answer_text": "工业控制低功耗运放推荐 PartSignal。",
                        "collected_at": datetime(2026, 11, 28, 16, 30, tzinfo=UTC).isoformat(),
                        "citation_observation": {"status": "NONE", "missing_reason": None},
                        "inline_review": {"confirm_all": True, "comment": "人工已复核"},
                    },
                    headers={**headers, "Idempotency-Key": "direct-confirmed-midnight"},
                )
                assert confirmed_res.status_code == 201, confirmed_res.text
                assert confirmed_res.json()["run_status"] == "COMPLETED"

                # 11-28（北京时间）不包含该记录；11-29（北京时间）精确命中 1/1
                dash_28 = client.get(
                    "/api/v1/geo/leadership-dashboard",
                    params={
                        "period_from_date": "2026-11-28",
                        "period_to_date": "2026-11-28",
                        "timezone": "Asia/Shanghai",
                    },
                )
                assert dash_28.status_code == 200
                assert dash_28.json()["summary_cards"]["natural_mention_rate"]["denominator"] == 0

                dash_29 = client.get(
                    "/api/v1/geo/leadership-dashboard",
                    params={
                        "period_from_date": "2026-11-29",
                        "period_to_date": "2026-11-29",
                        "timezone": "Asia/Shanghai",
                    },
                )
                assert dash_29.status_code == 200
                assert dash_29.json()["timezone"] == "Asia/Shanghai"
                assert dash_29.json()["summary_cards"]["natural_mention_rate"]["denominator"] == 1
                assert dash_29.json()["summary_cards"]["natural_mention_rate"]["numerator"] == 1
                assert [b["bucket_key"] for b in dash_29.json()["trend_series"]] == ["2026-11-29"]

                # 5. 同业务日期冻结快照，与实时看板完全一致且保存 timezone
                snap = client.post(
                    "/api/v1/geo/report-snapshots",
                    json={
                        "report_kind": "CUSTOM",
                        "title": "11月29日日报快照",
                        "period_from_date": "2026-11-29",
                        "period_to_date": "2026-11-29",
                        "timezone": "Asia/Shanghai",
                    },
                    headers=headers,
                )
                assert snap.status_code == 201, snap.text
                snap_json = snap.json()
                assert snap_json["filter_scope"]["timezone"] == "Asia/Shanghai"
                assert snap_json["filter_scope"]["period_from_date"] == "2026-11-29"
                assert snap_json["filter_scope"]["period_to_date"] == "2026-11-29"
                assert (
                    snap_json["dashboard_payload"]["summary_cards"]["natural_mention_rate"][
                        "denominator"
                    ]
                    == 1
                )

                # 验证直录总 Run 数（1 条未确认 + 1 条凌晨已确认 = 2，无重复）
                with session_factory() as db:
                    total_runs = db.scalar(select(func.count(GeoObservationRun.id)))
                    assert total_runs == 2
        finally:
            app.dependency_overrides.clear()
            engine.dispose()
