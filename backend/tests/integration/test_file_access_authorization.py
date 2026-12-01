"""Item 6 PostgreSQL 集成测试：角色 × 密级 × 业务对象归属的文件访问与签名下载授权矩阵。"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session, sessionmaker

from app.config import settings
from app.db import get_db
from app.main import app
from app.models.articles import (
    Article,
    ArticlePublication,
    ArticleRevision,
    ProductMaterialAttachment,
)
from app.models.configuration import PlatformProfile, QueryTopic
from app.models.content import ContentTask, ContentVersion
from app.models.geo_answers import GeoAnswerSnapshot
from app.models.geo_catalog import GeoSubject
from app.models.geo_files import FileRecord, GeoObservation, GeoObservationAttachment
from app.models.geo_manual_collection import GeoManualDraft
from app.models.geo_monitoring_plans import (
    GeoMonitoringPlan,
    GeoMonitoringPlanProfile,
    GeoMonitoringPlanPrompt,
    GeoMonitoringPlanSubject,
)
from app.models.geo_prompt_variants import GeoPromptVariant
from app.models.geo_runs import GeoObservationRun
from app.models.geo_surfaces import GeoCollectionProfile, GeoEngineSurface
from app.models.identity import User
from app.models.product_facts import FactVersion, Product
from app.models.publication import PlatformAccount, PublicationAttachment, PublicationWork
from app.security import hash_password
from tests.integration.test_identity_management import temporary_database


def _make_file(
    db: Session,
    *,
    uploader_id: uuid.UUID,
    access_level: str,
    category: str = "EVIDENCE",
    status: str = "VERIFIED",
) -> FileRecord:
    now = datetime.now(UTC)
    fid = uuid.uuid4()
    is_screenshot = category == "OPERATION_SCREENSHOT"
    ext = "png" if is_screenshot else "txt"
    content_type = "image/png" if is_screenshot else "text/plain"
    rec = FileRecord(
        id=fid,
        category=category,
        original_filename=f"{access_level.lower()}-{fid.hex[:6]}.{ext}",
        object_key=f"test/{category.lower()}/{fid}.{ext}",
        content_type=content_type,
        size=16,
        sha256="a" * 64,
        access_level=access_level,
        status=status,
        uploader_id=uploader_id,
        upload_expires_at=now + timedelta(hours=1),
        created_at=now,
        verified_at=now if status == "VERIFIED" else None,
    )
    db.add(rec)
    db.flush()
    return rec


def _make_user(username: str, display_name: str, password: str, account_type: str) -> User:
    return User(
        username=username,
        display_name=display_name,
        password_hash=hash_password(password),
        account_type=account_type,
        is_active=True,
        must_change_password=False,
    )


def _login(client: TestClient, username: str, password: str) -> str:
    resp = client.post("/api/v1/auth/login", json={"username": username, "password": password})
    assert resp.status_code == 200, resp.text
    return str(resp.json()["csrf_token"])


def _seed_base_fixture(db: Session) -> dict[str, str]:
    now = datetime.now(UTC)
    admin = _make_user("fa_admin", "管理员", "AdminPass12345!", "ADMIN")
    eng1 = _make_user("fa_eng1", "工程师1", "EngOnePass1234!", "ENGINEER")
    eng2 = _make_user("fa_eng2", "工程师2", "EngTwoPass1234!", "ENGINEER")
    viewer = _make_user("fa_viewer", "领导只读", "ViewerPass1234!", "VIEWER")
    db.add_all([admin, eng1, eng2, viewer])
    db.flush()

    # 1. 产品资料：PUBLIC / INTERNAL / RESTRICTED
    product = Product(
        part_number="FA-OPA100",
        normalized_part_number="faopa100",
        brand="PartSignal",
        normalized_brand="partsignal",
        category="OpAmp",
        status="ACTIVE",
        facts_body_markdown="规格正文",
        facts_classification="PUBLIC",
    )
    db.add(product)
    db.flush()
    f_mat_pub = _make_file(
        db, uploader_id=eng1.id, access_level="PUBLIC", category="PRODUCT_DATASHEET"
    )
    f_mat_int = _make_file(
        db, uploader_id=eng1.id, access_level="INTERNAL", category="PRODUCT_DATASHEET"
    )
    f_mat_res = _make_file(
        db, uploader_id=eng1.id, access_level="RESTRICTED", category="PRODUCT_DATASHEET"
    )
    for rec in (f_mat_pub, f_mat_int, f_mat_res):
        db.add(
            ProductMaterialAttachment(
                product_id=product.id,
                file_id=rec.id,
                display_label=rec.original_filename,
                created_by=eng1.id,
            )
        )

    # 2. 轻量文章发布截图：INTERNAL 与 RESTRICTED
    article = Article(
        product_id=product.id,
        title="文件授权测试文章",
        body_markdown="# 正文",
        origin_type="HUMAN",
        status="PUBLISHED",
        owner_id=eng1.id,
        created_by=eng1.id,
        updated_by=eng1.id,
    )
    db.add(article)
    db.flush()
    art_rev = ArticleRevision(
        article_id=article.id,
        revision_no=1,
        title=article.title,
        summary="",
        body_markdown=article.body_markdown,
        content_hash="d" * 64,
        change_summary="init",
        created_by=eng1.id,
    )
    db.add(art_rev)
    db.flush()
    f_pub_int = _make_file(
        db, uploader_id=eng1.id, access_level="INTERNAL", category="OPERATION_SCREENSHOT"
    )
    f_pub_res = _make_file(
        db, uploader_id=eng1.id, access_level="RESTRICTED", category="OPERATION_SCREENSHOT"
    )
    db.add_all(
        [
            ArticlePublication(
                article_id=article.id,
                article_revision_id=art_rev.id,
                platform_name_snapshot="知乎",
                actual_title="知乎版",
                final_url="https://zhuanlan.zhihu.com/p/90001",
                normalized_url="https://zhuanlan.zhihu.com/p/90001",
                hostname="zhuanlan.zhihu.com",
                published_at=now,
                screenshot_file_id=f_pub_int.id,
                registered_by=eng1.id,
            ),
            ArticlePublication(
                article_id=article.id,
                article_revision_id=art_rev.id,
                platform_name_snapshot="官网",
                actual_title="官网版",
                final_url="https://docs.partsignal.com/p/90002",
                normalized_url="https://docs.partsignal.com/p/90002",
                hostname="docs.partsignal.com",
                published_at=now,
                screenshot_file_id=f_pub_res.id,
                registered_by=eng1.id,
            ),
        ]
    )

    # 3. 运营专属：旧发布工单附件（INTERNAL，VIEWER 无权访问 PublicationWork）
    profile = PlatformProfile(
        name="测试平台FA", slug="test-platform-fa", allowed_domains=["example.com"], is_active=True
    )
    db.add(profile)
    db.flush()
    account = PlatformAccount(
        platform_profile_id=profile.id,
        label="测试账号",
        account_identifier="acct-fa",
        is_active=True,
    )
    fact_v = FactVersion(
        product_id=product.id,
        version=1,
        status="APPROVED",
        body_markdown="规格正文",
        classification="PUBLIC",
        change_summary="init",
        created_by=eng1.id,
        approved_by=admin.id,
        approved_at=now,
    )
    db.add_all([account, fact_v])
    db.flush()
    task = ContentTask(
        product_id=product.id,
        fact_version_id=fact_v.id,
        platform_profile_id=profile.id,
        platform_profile_name_snapshot=profile.name,
        status="OPEN",
        created_by=eng1.id,
    )
    db.add(task)
    db.flush()
    cv = ContentVersion(
        task_id=task.id, fact_version_id=fact_v.id, version=1, source_type="HUMAN",
        title="正文", summary="摘要", body_markdown="正文", tags=["test"],
        content_hash="b" * 64, status="APPROVED", quality_issues=[], change_summary="init",
        created_by=eng1.id,
    )
    db.add(cv)
    db.flush()
    task.current_content_version_id = cv.id
    db.flush()
    work = PublicationWork(
        idempotency_key=f"fa-work-{uuid.uuid4().hex}",
        content_task_id=task.id,
        content_version_id=cv.id,
        platform_profile_id=profile.id,
        platform_profile_id_snapshot=profile.id,
        platform_profile_name_snapshot=profile.name,
        platform_account_id=account.id,
        platform_account_label_snapshot=account.label,
        account_identifier_snapshot=account.account_identifier,
        content_hash=cv.content_hash,
        status="PREPARING",
        created_by=eng1.id,
    )
    db.add(work)
    db.flush()
    f_work_int = _make_file(
        db, uploader_id=eng1.id, access_level="INTERNAL", category="PUBLICATION_ASSET"
    )
    db.add(PublicationAttachment(publication_work_id=work.id, file_id=f_work_int.id))

    # 4. GEO 计划与旧观测附件（批次由真实 HTTP API 创建以确保快照 100% 合规）
    topic = QueryTopic(
        canonical_question="工业控制运放选型问题FA", intent_type="PRODUCT", variants=[]
    )
    db.add(topic)
    db.flush()
    pv = GeoPromptVariant(
        query_topic_id=topic.id,
        prompt_text="工业控制领域低功耗运放芯片有哪些推荐方案?",
        mention_mode="UNBRANDED",
        prompt_category="NATURAL_DEMAND",
        language_code="zh-cn",
        region_code="CN",
        priority="CORE",
        is_active=True,
        created_by=eng1.id,
    )
    subject = GeoSubject(
        subject_type="OWN_BRAND",
        canonical_name="PartSignalFA",
        normalized_name="partsignalfa",
        display_name="PartSignalFA",
        is_active=True,
        created_by=eng1.id,
    )
    surface = GeoEngineSurface(
        name="豆包FA",
        slug="doubao-fa",
        surface_kind="CONSUMER_UI",
        provider_brand="CUSTOM",
        compliance_status="APPROVED",
        capabilities={
            "answer_text": True, "citations": True, "web_search_signal": True,
            "model_version": False, "usage": False, "cost": False,
        },
        is_active=True,
        created_by=eng1.id,
    )
    db.add_all([pv, subject, surface])
    db.flush()
    cprofile = GeoCollectionProfile(
        engine_surface_id=surface.id,
        name="豆包网页端FA",
        collection_mode="MANUAL",
        adapter_key="manual",
        language_code="zh-cn",
        region_code="CN",
        login_state="AUTHENTICATED",
        web_search_policy="REQUIRED",
        settings_json={"require_screenshot": False},
        is_active=True,
        created_by=eng1.id,
    )
    db.add(cprofile)
    db.flush()
    plan = GeoMonitoringPlan(
        name="FA授权测试计划",
        description="",
        status="DISABLED",
        repeat_count=2,
        schedule_kind="MANUAL_ONLY",
        timezone="Asia/Shanghai",
        rule_set_revision=1,
        plan_role="STANDARD",
        created_by=eng1.id,
        updated_by=eng1.id,
    )
    db.add(plan)
    db.flush()
    db.add_all(
        [
            GeoMonitoringPlanSubject(plan_id=plan.id, subject_id=subject.id, role="PRIMARY"),
            GeoMonitoringPlanPrompt(plan_id=plan.id, prompt_variant_id=pv.id),
            GeoMonitoringPlanProfile(plan_id=plan.id, collection_profile_id=cprofile.id),
        ]
    )

    old_obs = GeoObservation(
        observation_kind="LEGACY_MODEL_RESULT",
        query_topic_id=topic.id,
        product_id=product.id,
        actual_prompt="旧模型完整问题FA",
        model_name="ChatGPT",
        model_version="legacy",
        tested_at=now,
        web_search_enabled=True,
        answer_summary="完整回答摘要",
        mentioned=True,
        recommendation="RECOMMENDED",
        accuracy="ACCURATE",
        notes="旧观测",
        tested_by=eng1.id,
    )
    db.add(old_obs)
    db.flush()
    f_obs_int = _make_file(db, uploader_id=eng1.id, access_level="INTERNAL")
    f_obs_res = _make_file(db, uploader_id=eng1.id, access_level="RESTRICTED")
    db.add_all(
        [
            GeoObservationAttachment(observation_id=old_obs.id, file_id=f_obs_int.id),
            GeoObservationAttachment(observation_id=old_obs.id, file_id=f_obs_res.id),
        ]
    )
    f_unlinked_pub = _make_file(db, uploader_id=eng1.id, access_level="PUBLIC")
    f_pending_pub = _make_file(db, uploader_id=eng1.id, access_level="PUBLIC", status="PENDING")
    db.commit()
    return {
        "eng1": str(eng1.id), "product": str(product.id), "plan": str(plan.id),
        "prompt_text": pv.prompt_text, "old_obs": str(old_obs.id),
        "mat_pub": str(f_mat_pub.id), "mat_int": str(f_mat_int.id), "mat_res": str(f_mat_res.id),
        "pub_int": str(f_pub_int.id), "pub_res": str(f_pub_res.id), "work_int": str(f_work_int.id),
        "unlinked_pub": str(f_unlinked_pub.id), "pending_pub": str(f_pending_pub.id),
    }


@pytest.mark.integration
def test_file_access_level_and_business_object_authorization_matrix(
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
            ids = _seed_base_fixture(db)

        app.dependency_overrides[get_db] = override_get_db
        try:
            with (
                TestClient(app) as c_admin,
                TestClient(app) as c_eng1,
                TestClient(app) as c_eng2,
                TestClient(app) as c_viewer,
            ):
                _login(c_admin, "fa_admin", "AdminPass12345!")
                eng1_csrf = _login(c_eng1, "fa_eng1", "EngOnePass1234!")
                _login(c_eng2, "fa_eng2", "EngTwoPass1234!")
                _login(c_viewer, "fa_viewer", "ViewerPass1234!")

                # 激活计划并通过真实 API 创建含 2 条 PENDING runs 的批次
                act_resp = c_eng1.post(
                    f"/api/v1/geo/monitoring-plans/{ids['plan']}/activate",
                    json={"expected_revision": 0},
                    headers={"X-CSRF-Token": eng1_csrf},
                )
                assert act_resp.status_code == 200, act_resp.text
                batch_resp = c_eng1.post(
                    "/api/v1/geo/observation-batches",
                    json={
                        "source": "PLAN",
                        "plan_id": ids["plan"],
                        "expected_revision": act_resp.json()["revision"],
                    },
                    headers={"X-CSRF-Token": eng1_csrf, "Idempotency-Key": "fa-batch-1"},
                )
                assert batch_resp.status_code == 201, batch_resp.text
                batch_id = uuid.UUID(batch_resp.json()["batch_id"])

                with session_factory() as db:
                    now = datetime.now(UTC)
                    eng1_id = uuid.UUID(ids["eng1"])
                    runs = list(
                        db.scalars(
                            select(GeoObservationRun)
                            .where(GeoObservationRun.batch_id == batch_id)
                            .order_by(GeoObservationRun.repeat_index.asc())
                        )
                    )
                    assert len(runs) == 2
                    run_submitted, run_draft = runs

                    f_ans_int = _make_file(
                        db,
                        uploader_id=eng1_id,
                        access_level="INTERNAL",
                        category="OPERATION_SCREENSHOT",
                    )
                    f_ans_res = _make_file(
                        db, uploader_id=eng1_id, access_level="RESTRICTED", category="EVIDENCE"
                    )
                    db.add(
                        GeoAnswerSnapshot(
                            run_id=run_submitted.id,
                            prompt_text=ids["prompt_text"],
                            answer_text="PartSignalFA 推荐回答",
                            answer_format="TEXT",
                            raw_payload_summary={
                                "schema_version": 1, "payload_format": "TEXT",
                                "payload_bytes": 16, "finish_reason": None,
                            },
                            raw_payload_file_id=f_ans_res.id,
                            screenshot_file_id=f_ans_int.id,
                            citation_count=0,
                            collected_at=now,
                        )
                    )
                    db.flush()
                    run_submitted.status = "COLLECTED"
                    run_submitted.started_at = run_submitted.started_at or now
                    run_submitted.collected_at = now
                    run_submitted.revision += 1

                    f_draft_int = _make_file(
                        db,
                        uploader_id=eng1_id,
                        access_level="INTERNAL",
                        category="OPERATION_SCREENSHOT",
                    )
                    db.add(
                        GeoManualDraft(
                            run_id=run_draft.id,
                            draft_revision=1,
                            draft={
                                "answer_text": "草稿", "answer_format": "TEXT",
                                "source_product": None, "source_model": None,
                                "source_version": None, "web_search_observed": None,
                                "raw_payload_summary": {
                                    "schema_version": 1, "payload_format": None,
                                    "payload_bytes": None, "finish_reason": None,
                                },
                                "raw_payload_file_id": None,
                                "screenshot_file_id": str(f_draft_int.id),
                                "citations": [], "collected_at": now.isoformat(),
                            },
                            screenshot_file_id=f_draft_int.id,
                            updated_by=eng1_id,
                        )
                    )
                    db.commit()
                    ids["run_submitted"] = str(run_submitted.id)
                    ids["ans_int"] = str(f_ans_int.id)
                    ids["ans_res"] = str(f_ans_res.id)
                    ids["draft_int"] = str(f_draft_int.id)

                # A. 元数据与下载 URL 核心权限矩阵（admin / eng1上传者 / eng2他员 / viewer）
                matrix = [
                    ("mat_pub", (200, 200), (200, 200), (200, 200), (200, 200)),
                    ("mat_int", (200, 200), (200, 200), (200, 200), (200, 200)),
                    ("mat_res", (200, 200), (200, 200), (200, 200), (403, 403)),
                    ("pub_int", (200, 200), (200, 200), (200, 200), (200, 200)),
                    ("pub_res", (200, 200), (200, 200), (200, 200), (403, 403)),
                    ("ans_int", (200, 200), (200, 200), (200, 200), (200, 200)),
                    ("ans_res", (200, 200), (200, 200), (200, 200), (403, 403)),
                    ("work_int", (200, 200), (200, 200), (200, 200), (403, 403)),
                    ("draft_int", (200, 200), (200, 200), (200, 200), (403, 403)),
                    ("unlinked_pub", (200, 200), (200, 200), (403, 403), (403, 403)),
                    ("pending_pub", (200, 409), (200, 409), (403, 403), (403, 403)),
                ]
                clients = (c_admin, c_eng1, c_eng2, c_viewer)
                for key, *expected_pairs in matrix:
                    fid = ids[key]
                    for client, (exp_meta, exp_dl) in zip(clients, expected_pairs, strict=True):
                        r_meta = client.get(f"/api/v1/files/{fid}")
                        assert r_meta.status_code == exp_meta, (key, exp_meta, r_meta.text)
                        r_dl = client.get(f"/api/v1/files/{fid}/download-url")
                        assert r_dl.status_code == exp_dl, (key, exp_dl, r_dl.text)
                        if exp_dl == 200:
                            assert r_dl.headers.get("cache-control") == "no-store"

                # B. 侧门收口 #1：产品资料列表对 VIEWER 隐藏 RESTRICTED 资料
                v_mats = c_viewer.get(f"/api/v1/products/{ids['product']}/materials")
                assert v_mats.status_code == 200
                assert {item["file_id"] for item in v_mats.json()["items"]} == {
                    ids["mat_pub"],
                    ids["mat_int"],
                }
                e_mats = c_eng2.get(f"/api/v1/products/{ids['product']}/materials")
                assert e_mats.status_code == 200
                assert {item["file_id"] for item in e_mats.json()["items"]} == {
                    ids["mat_pub"],
                    ids["mat_int"],
                    ids["mat_res"],
                }

                # C. 侧门收口 #2：getGeoObservationRun 不向 VIEWER 签发 RESTRICTED 证据 URL
                v_run = c_viewer.get(f"/api/v1/geo/observation-runs/{ids['run_submitted']}")
                assert v_run.status_code == 200, v_run.text
                assert [f["id"] for f in v_run.json()["evidence_files"]] == [ids["ans_int"]]
                e_run = c_eng2.get(f"/api/v1/geo/observation-runs/{ids['run_submitted']}")
                assert e_run.status_code == 200
                assert {f["id"] for f in e_run.json()["evidence_files"]} == {
                    ids["ans_int"],
                    ids["ans_res"],
                }

                # D. 侧门收口 #3：getGeoObservationDetail 不向 VIEWER 签发 RESTRICTED 附件 URL
                v_obs = c_viewer.get(f"/api/v1/geo-observations/{ids['old_obs']}/detail")
                assert v_obs.status_code == 200, v_obs.text
                assert len(v_obs.json()["evidence"]) == 1
                assert v_obs.json()["evidence"][0]["file"]["access_level"] == "INTERNAL"
                e_obs = c_eng2.get(f"/api/v1/geo-observations/{ids['old_obs']}/detail")
                assert e_obs.status_code == 200
                assert len(e_obs.json()["evidence"]) == 2
        finally:
            app.dependency_overrides.clear()
            engine.dispose()
