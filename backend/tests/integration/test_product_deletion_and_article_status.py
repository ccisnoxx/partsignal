"""产品删除投影全外键闭环与文章/发布移除状态同步 PG 集成回归测试。"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, text
from sqlalchemy.orm import Session, sessionmaker

from app.db import get_db
from app.main import app
from app.models.article_ai_jobs import ArticleAiDraftJob
from app.models.geo_files import FileRecord
from app.models.identity import User
from app.security import hash_password
from app.services import product_facts as product_service
from tests.integration.test_identity_management import temporary_database

pytestmark = pytest.mark.integration


def test_product_deletion_covers_all_pg_fks_and_article_publication_status_sync() -> None:
    """验证 products.id 全 PG 外键删除投影与发布移除/恢复/归档时的文章状态同步。"""
    with temporary_database() as database_url:
        engine = create_engine(database_url)
        session_factory = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)

        def override_get_db() -> Session:
            db = session_factory()
            try:
                yield db
            finally:
                db.close()

        # 1. 校验真实 PG catalog 中所有指向 products.id 的外键都在 PRODUCT_DELETION_REFERENCES 中
        with engine.connect() as conn:
            pg_product_fks = {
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
                          AND parent.relname = 'products'
                        """
                    )
                ).all()
            }
        product_service.assert_product_references_complete()
        assert pg_product_fks == set(product_service.registered_product_reference_columns())

        with session_factory() as db:
            admin = User(
                username="del_sync_admin",
                display_name="删除与同步测试管理员",
                password_hash=hash_password("DelSyncPass123!"),
                account_type="ADMIN",
                is_active=True,
                must_change_password=False,
            )
            db.add(admin)
            db.commit()
            admin_id = admin.id

        app.dependency_overrides[get_db] = override_get_db
        try:
            with TestClient(app) as client:
                login = client.post(
                    "/api/v1/auth/login",
                    json={"username": "del_sync_admin", "password": "DelSyncPass123!"},
                )
                assert login.status_code == 200
                headers = {"X-CSRF-Token": login.json()["csrf_token"]}

                def _create_product(part: str) -> tuple[str, int]:
                    resp = client.post(
                        "/api/v1/products",
                        json={"part_number": part, "brand": "PartSignal", "category": "运放"},
                        headers=headers,
                    )
                    assert resp.status_code == 201, resp.text
                    body = resp.json()
                    return str(body["id"]), int(body["revision"])

                # 2. 产品仅挂载资料附件时：列表投影显示 PRODUCT_MATERIAL 阻断，删除返回 409
                p_mat_id, p_mat_rev = _create_product("PS-DEL-MAT")
                now = datetime.now(UTC)
                with session_factory() as db:
                    mat_file = FileRecord(
                        uploader_id=admin_id,
                        category="PRODUCT_DATASHEET",
                        access_level="INTERNAL",
                        object_key=f"test/mat/{uuid.uuid4().hex}.pdf",
                        original_filename="spec.pdf",
                        content_type="application/pdf",
                        size=256,
                        sha256="d" * 64,
                        status="VERIFIED",
                        upload_expires_at=now + timedelta(hours=1),
                        verified_at=now,
                    )
                    db.add(mat_file)
                    db.commit()
                    mat_file_id = str(mat_file.id)

                att = client.post(
                    f"/api/v1/products/{p_mat_id}/materials",
                    json={"file_id": mat_file_id, "display_label": "官方手册"},
                    headers=headers,
                )
                assert att.status_code == 201, att.text

                listed_mat = client.get("/api/v1/products", params={"search": "PS-DEL-MAT"}).json()
                mat_item = listed_mat["items"][0]
                assert "DELETE" not in mat_item["available_actions"]
                assert {"type": "PRODUCT_MATERIAL", "count": 1} in mat_item["deletion"]["blockers"]

                del_mat = client.delete(
                    f"/api/v1/products/{p_mat_id}",
                    params={"expected_revision": p_mat_rev},
                    headers=headers,
                )
                assert del_mat.status_code == 409
                assert del_mat.json()["error"]["code"] == "PRODUCT_IN_USE"

                # 3. 产品仅存在失败的 AI 生稿任务时：列表投影显示 ARTICLE_AI_GENERATION_JOB 阻断
                p_job_id, p_job_rev = _create_product("PS-DEL-JOB")
                with session_factory() as db:
                    db.add(
                        ArticleAiDraftJob(
                            actor_id=admin_id,
                            idempotency_key="prod-del-job-key",
                            request_hash="e" * 64,
                            product_id=uuid.UUID(p_job_id),
                            product_facts_revision=0,
                            frozen_product_snapshot={"facts_classification": "PUBLIC"},
                            frozen_prompt_snapshot={},
                            frozen_model_snapshot={},
                            status="FAILED",
                            provider_call_state="FAILED",
                            attempt_count=1,
                            error_code="AI_PROVIDER_ERROR",
                            error_summary="失败任务保留追溯",
                            request_id="req-prod-del-job",
                            created_at=now,
                            updated_at=now,
                            finished_at=now,
                        )
                    )
                    db.commit()

                listed_job = client.get("/api/v1/products", params={"search": "PS-DEL-JOB"}).json()
                job_item = listed_job["items"][0]
                assert "DELETE" not in job_item["available_actions"]
                assert {
                    "type": "ARTICLE_AI_GENERATION_JOB",
                    "count": 1,
                } in job_item["deletion"]["blockers"]

                del_job = client.delete(
                    f"/api/v1/products/{p_job_id}",
                    params={"expected_revision": p_job_rev},
                    headers=headers,
                )
                assert del_job.status_code == 409
                assert del_job.json()["error"]["code"] == "PRODUCT_IN_USE"

                # 4. 产品关联文章台账 + 文章与发布记录状态同步全链路
                p_art_id, p_art_rev = _create_product("PS-DEL-ART")

                # 新建文章直接设为 PUBLISHED 必须被拒绝
                bad_create = client.post(
                    "/api/v1/articles",
                    json={
                        "product_id": p_art_id,
                        "title": "不可直接已发布",
                        "body_markdown": "# 正文",
                        "status": "PUBLISHED",
                    },
                    headers=headers,
                )
                assert bad_create.status_code == 422

                created_art = client.post(
                    "/api/v1/articles",
                    json={
                        "product_id": p_art_id,
                        "title": "发布状态同步测试文章",
                        "body_markdown": "# 正文内容",
                        "origin_type": "HUMAN",
                    },
                    headers=headers,
                )
                assert created_art.status_code == 201, created_art.text
                art_id = created_art.json()["id"]
                assert created_art.json()["status"] == "DRAFT"
                assert created_art.json()["has_active_publication"] is False
                assert created_art.json()["removed_publication_count"] == 0

                # 产品删除投影必须报告 ARTICLE 阻断并返回 409
                listed_art = client.get("/api/v1/products", params={"search": "PS-DEL-ART"}).json()
                assert {"type": "ARTICLE", "count": 1} in listed_art["items"][0]["deletion"][
                    "blockers"
                ]
                assert (
                    client.delete(
                        f"/api/v1/products/{p_art_id}",
                        params={"expected_revision": p_art_rev},
                        headers=headers,
                    ).status_code
                    == 409
                )

                # 无活跃发布时直接 PATCH 文章状态为 PUBLISHED 必须被拒绝（409）
                bad_patch = client.patch(
                    f"/api/v1/articles/{art_id}",
                    json={"expected_revision": 0, "status": "PUBLISHED"},
                    headers=headers,
                )
                assert bad_patch.status_code == 409
                assert bad_patch.json()["error"]["code"] == "INVALID_STATE_TRANSITION"

                # 登记 2 条发布记录 -> 文章自动升为 PUBLISHED
                pub1 = client.post(
                    f"/api/v1/articles/{art_id}/publications",
                    json={
                        "platform_name": "知乎",
                        "actual_title": "知乎版",
                        "final_url": "https://zhuanlan.zhihu.com/p/55001",
                        "published_at": now.isoformat(),
                    },
                    headers=headers,
                )
                assert pub1.status_code == 201
                pub2 = client.post(
                    f"/api/v1/articles/{art_id}/publications",
                    json={
                        "platform_name": "CSDN",
                        "actual_title": "CSDN版",
                        "final_url": "https://blog.csdn.net/demo/article/details/55002",
                        "published_at": now.isoformat(),
                    },
                    headers=headers,
                )
                assert pub2.status_code == 201

                d1 = client.get(f"/api/v1/articles/{art_id}").json()
                assert d1["status"] == "PUBLISHED"
                assert d1["has_active_publication"] is True
                assert d1["publication_count"] == 2
                assert d1["removed_publication_count"] == 0

                # 移除第 1 条发布 -> 仍有 1 条活跃，保持 PUBLISHED
                rm1 = client.patch(
                    f"/api/v1/article-publications/{pub1.json()['id']}",
                    json={
                        "expected_revision": 0,
                        "registration_status": "REMOVED",
                        "comment": "知乎下架",
                    },
                    headers=headers,
                )
                assert rm1.status_code == 200
                d2 = client.get(f"/api/v1/articles/{art_id}").json()
                assert d2["status"] == "PUBLISHED"
                assert d2["has_active_publication"] is True
                assert d2["publication_count"] == 1
                assert d2["removed_publication_count"] == 1

                # 移除最后 1 条活跃发布 -> 文章状态自动回落为 READY，不再虚报 PUBLISHED
                rm2 = client.patch(
                    f"/api/v1/article-publications/{pub2.json()['id']}",
                    json={
                        "expected_revision": 0,
                        "registration_status": "REMOVED",
                        "comment": "CSDN下架",
                    },
                    headers=headers,
                )
                assert rm2.status_code == 200
                d3 = client.get(f"/api/v1/articles/{art_id}").json()
                assert d3["status"] == "READY"
                assert d3["has_active_publication"] is False
                assert d3["publication_count"] == 0
                assert d3["removed_publication_count"] == 2

                # 恢复 pub2 为 REGISTERED -> 文章自动恢复 PUBLISHED
                restore2 = client.patch(
                    f"/api/v1/article-publications/{pub2.json()['id']}",
                    json={
                        "expected_revision": rm2.json()["revision"],
                        "registration_status": "REGISTERED",
                        "comment": "恢复上线",
                    },
                    headers=headers,
                )
                assert restore2.status_code == 200
                d4 = client.get(f"/api/v1/articles/{art_id}").json()
                assert d4["status"] == "PUBLISHED"
                assert d4["has_active_publication"] is True
                assert d4["publication_count"] == 1
                assert d4["removed_publication_count"] == 1

                # 归档文章后再移除活跃发布 -> 保持 ARCHIVED，不误改成 READY
                arch = client.patch(
                    f"/api/v1/articles/{art_id}",
                    json={"expected_revision": d4["revision"], "status": "ARCHIVED"},
                    headers=headers,
                )
                assert arch.status_code == 200
                rm_after_arch = client.patch(
                    f"/api/v1/article-publications/{pub2.json()['id']}",
                    json={
                        "expected_revision": restore2.json()["revision"],
                        "registration_status": "REMOVED",
                        "comment": "归档后下架",
                    },
                    headers=headers,
                )
                assert rm_after_arch.status_code == 200
                d5 = client.get(f"/api/v1/articles/{art_id}").json()
                assert d5["status"] == "ARCHIVED"
                assert d5["has_active_publication"] is False
                assert d5["publication_count"] == 0
                assert d5["removed_publication_count"] == 2
        finally:
            app.dependency_overrides.clear()
            engine.dispose()
