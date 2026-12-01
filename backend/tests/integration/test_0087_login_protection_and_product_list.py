"""真实 PostgreSQL 集成测试：0087 登录防爆破/安全审计与产品列表 SQL 下推。"""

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

from app.db import get_db
from app.main import app
from app.models.identity import AuthLoginAttempt, User
from app.models.product_facts import FactReviewRecord, FactVersion, Product
from app.schemas.product_facts import ProductFactStatus, ProductSort, ProductWorkflowStage
from app.security import hash_password
from app.services import auth_login_protection
from app.services import identity as identity_service
from app.services.product_facts import list_products, products_out
from tests.integration.test_identity_management import temporary_database


@pytest.mark.integration
def test_0087_login_protection_and_sql_product_list(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    backend_dir = Path(__file__).resolve().parents[2]
    with temporary_database() as database_url:
        downgrade = subprocess.run(
            [sys.executable, "-m", "alembic", "downgrade", "0086_article_ai_draft_jobs"],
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
                username="admin_b3",
                display_name="管理员B3",
                password_hash=hash_password("AdminPass12345!"),
                account_type="ADMIN",
                is_active=True,
                must_change_password=False,
            )
            disabled_user = User(
                username="disabled_b3",
                display_name="停用用户B3",
                password_hash=hash_password("DisabledPass123!"),
                account_type="ENGINEER",
                is_active=False,
                must_change_password=False,
            )
            db.add_all([admin, disabled_user])
            db.commit()
            admin_id = admin.id
            disabled_id = disabled_user.id

        dummy_calls: list[str] = []
        original_dummy = identity_service.verify_dummy_password

        def tracked_dummy(password: str) -> None:
            dummy_calls.append(password)
            original_dummy(password)

        monkeypatch.setattr(identity_service, "verify_dummy_password", tracked_dummy)
        monkeypatch.setattr(auth_login_protection, "LOGIN_PAIR_MAX_FAILURES", 3)

        app.dependency_overrides[get_db] = override_get_db
        try:
            with TestClient(app) as client:
                # 超长密码在 Schema 边界 422 拦截，不进入 Argon2
                oversized = client.post(
                    "/api/v1/auth/login",
                    json={"username": "admin_b3", "password": "A" * 129},
                )
                assert oversized.status_code == 422
                assert dummy_calls == []

                # 不存在账号与停用账号均走完哑 Argon2 校验并持久化失败审计
                assert (
                    client.post(
                        "/api/v1/auth/login",
                        json={"username": "ghost_user", "password": "WrongPassword123!"},
                    ).status_code
                    == 401
                )
                assert (
                    client.post(
                        "/api/v1/auth/login",
                        json={"username": "disabled_b3", "password": "DisabledPass123!"},
                    ).status_code
                    == 401
                )
                assert len(dummy_calls) == 2

                # 同一 IP+用户名 连续失败 3 次后触发 429 RATE_LIMITED + Retry-After
                for _ in range(3):
                    resp = client.post(
                        "/api/v1/auth/login",
                        json={"username": "brute_target", "password": "WrongPassword123!"},
                    )
                    assert resp.status_code == 401
                blocked = client.post(
                    "/api/v1/auth/login",
                    json={"username": "brute_target", "password": "WrongPassword123!"},
                )
                assert blocked.status_code == 429
                assert blocked.json()["error"]["code"] == "RATE_LIMITED"
                assert int(blocked.headers["Retry-After"]) >= 1

                # 管理员失败 2 次后成功登录，连续失败计数应被重置
                for _ in range(2):
                    assert (
                        client.post(
                            "/api/v1/auth/login",
                            json={"username": "admin_b3", "password": "WrongPassword123!"},
                        ).status_code
                        == 401
                    )
                login_ok = client.post(
                    "/api/v1/auth/login",
                    json={"username": "admin_b3", "password": "AdminPass12345!"},
                )
                assert login_ok.status_code == 200
                csrf_headers = {"X-CSRF-Token": login_ok.json()["csrf_token"]}

                for _ in range(2):
                    assert (
                        client.post(
                            "/api/v1/auth/login",
                            json={"username": "admin_b3", "password": "WrongPassword123!"},
                        ).status_code
                        == 401
                    )

                # auth_login_attempts 禁止篡改，但物理删除停用用户时 ON DELETE SET NULL 放行
                with session_factory() as db:
                    attempt = db.scalar(
                        select(AuthLoginAttempt).where(
                            AuthLoginAttempt.username_normalized == "disabled_b3"
                        )
                    )
                    assert attempt is not None and attempt.user_id == disabled_id
                    with pytest.raises(DBAPIError):
                        db.execute(
                            text(
                                "UPDATE auth_login_attempts SET outcome = 'SUCCESS' WHERE id = :id"
                            ),
                            {"id": attempt.id},
                        )
                    db.rollback()

                del_user = client.delete(
                    f"/api/v1/users/{disabled_id}?expected_revision=0",
                    headers=csrf_headers,
                )
                assert del_user.status_code == 204
                with session_factory() as db:
                    preserved = db.scalar(
                        select(AuthLoginAttempt).where(
                            AuthLoginAttempt.username_normalized == "disabled_b3"
                        )
                    )
                    assert preserved is not None and preserved.user_id is None

                # list_products() SQL 下推与 products_out 全状态等价性验证
                t0 = datetime(2026, 11, 1, 0, 0, tzinfo=UTC)
                with session_factory() as db:
                    p_empty = Product(
                        part_number="B3-EMPTY",
                        normalized_part_number="b3empty",
                        brand="Alpha",
                        normalized_brand="alpha",
                        category="MCU",
                        status="ACTIVE",
                        facts_body_markdown="   \n\t ",
                        facts_classification="PUBLIC",
                        created_at=t0,
                        updated_at=t0,
                    )
                    p_approved = Product(
                        part_number="B3-SAME",
                        normalized_part_number="b3same1",
                        brand="Beta",
                        normalized_brand="beta",
                        category="MCU",
                        status="ACTIVE",
                        facts_body_markdown="批准正文",
                        facts_classification="PUBLIC",
                        created_at=t0,
                        updated_at=t0 + timedelta(hours=1),
                    )
                    p_editing = Product(
                        part_number="B3-SAME",
                        normalized_part_number="b3same2",
                        brand="Beta",
                        normalized_brand="beta",
                        category="MCU",
                        status="ACTIVE",
                        facts_body_markdown="工作区已修改",
                        facts_classification="PUBLIC",
                        created_at=t0,
                        updated_at=t0 + timedelta(hours=2),
                    )
                    p_pending = Product(
                        part_number="B3-PEND_%",
                        normalized_part_number="b3pend",
                        brand="Gamma",
                        normalized_brand="gamma",
                        category="MCU",
                        status="ACTIVE",
                        facts_body_markdown="待审核正文",
                        facts_classification="PUBLIC",
                        created_at=t0,
                        updated_at=t0 + timedelta(hours=3),
                    )
                    p_retired = Product(
                        part_number="B3-RET",
                        normalized_part_number="b3ret",
                        brand="Delta",
                        normalized_brand="delta",
                        category="MCU",
                        status="RETIRED",
                        facts_body_markdown="停用正文",
                        facts_classification="PUBLIC",
                        created_at=t0,
                        updated_at=t0 + timedelta(hours=4),
                    )
                    db.add_all([p_empty, p_approved, p_editing, p_pending, p_retired])
                    db.flush()

                    fv_approved = FactVersion(
                        product_id=p_approved.id,
                        version=1,
                        status="APPROVED",
                        body_markdown="批准正文",
                        classification="PUBLIC",
                        change_summary="v1",
                        created_by=admin_id,
                        created_at=t0 + timedelta(hours=1),
                        approved_at=t0 + timedelta(hours=1),
                    )
                    fv_editing = FactVersion(
                        product_id=p_editing.id,
                        version=1,
                        status="APPROVED",
                        body_markdown="旧批准正文",
                        classification="PUBLIC",
                        change_summary="v1",
                        created_by=admin_id,
                        created_at=t0 + timedelta(hours=1),
                        approved_at=t0 + timedelta(hours=1),
                    )
                    fv_pending = FactVersion(
                        product_id=p_pending.id,
                        version=1,
                        status="PENDING_REVIEW",
                        body_markdown="待审核正文",
                        classification="PUBLIC",
                        change_summary="v1",
                        created_by=admin_id,
                        created_at=t0 + timedelta(hours=3),
                    )
                    db.add_all([fv_approved, fv_editing, fv_pending])
                    db.flush()
                    db.add(
                        FactReviewRecord(
                            fact_version_id=fv_approved.id,
                            action="APPROVE",
                            comment="ok",
                            actor_id=admin_id,
                            created_at=t0 + timedelta(hours=10),
                        )
                    )
                    db.commit()

                    all_projected = products_out(
                        db, [p_empty, p_approved, p_editing, p_pending, p_retired], can_delete=True
                    )
                    by_id = {item.id: item for item in all_projected}
                    assert by_id[p_empty.id].workflow_stage == ProductWorkflowStage.FACTS_EMPTY
                    assert by_id[p_approved.id].workflow_stage == ProductWorkflowStage.FACT_APPROVED
                    assert by_id[p_editing.id].workflow_stage == ProductWorkflowStage.FACTS_EDITING
                    assert (
                        by_id[p_pending.id].workflow_stage
                        == ProductWorkflowStage.FACT_REVIEW_PENDING
                    )
                    assert by_id[p_retired.id].workflow_stage == ProductWorkflowStage.RETIRED

                    res_approved = list_products(
                        db=db,
                        can_delete=True,
                        page=1,
                        page_size=10,
                        search=None,
                        sort=ProductSort.UPDATED_DESC,
                        fact_status=ProductFactStatus.APPROVED,
                        workflow_stage=ProductWorkflowStage.FACT_APPROVED,
                    )
                    assert res_approved.total == 1
                    assert [item.id for item in res_approved.items] == [p_approved.id]

                    res_editing = list_products(
                        db=db,
                        can_delete=True,
                        page=1,
                        page_size=10,
                        search=None,
                        sort=ProductSort.MODEL_ASC,
                        fact_status=ProductFactStatus.APPROVED,
                        workflow_stage=ProductWorkflowStage.FACTS_EDITING,
                    )
                    assert res_editing.total == 1
                    assert [item.id for item in res_editing.items] == [p_editing.id]

                    res_empty = list_products(
                        db=db,
                        can_delete=True,
                        page=1,
                        page_size=10,
                        search=None,
                        sort=ProductSort.MODEL_ASC,
                        fact_status=ProductFactStatus.NOT_ENTERED,
                        workflow_stage=ProductWorkflowStage.FACTS_EMPTY,
                    )
                    assert res_empty.total == 1
                    assert [item.id for item in res_empty.items] == [p_empty.id]

                    res_escape = list_products(
                        db=db,
                        can_delete=True,
                        page=1,
                        page_size=10,
                        search="PEND_%",
                        sort=ProductSort.MODEL_ASC,
                        fact_status=None,
                        workflow_stage=None,
                    )
                    assert res_escape.total == 1
                    assert [item.id for item in res_escape.items] == [p_pending.id]

                    res_updated = list_products(
                        db=db,
                        can_delete=True,
                        page=1,
                        page_size=2,
                        search=None,
                        sort=ProductSort.UPDATED_DESC,
                        fact_status=None,
                        workflow_stage=None,
                    )
                    assert res_updated.total == 5
                    assert len(res_updated.items) == 2
                    assert res_updated.items[0].id == p_approved.id

                    res_tie_p1 = list_products(
                        db=db,
                        can_delete=True,
                        page=1,
                        page_size=1,
                        search="B3-SAME",
                        sort=ProductSort.MODEL_ASC,
                        fact_status=None,
                        workflow_stage=None,
                    )
                    res_tie_p2 = list_products(
                        db=db,
                        can_delete=True,
                        page=2,
                        page_size=1,
                        search="B3-SAME",
                        sort=ProductSort.MODEL_ASC,
                        fact_status=None,
                        workflow_stage=None,
                    )
                    assert res_tie_p1.total == 2 and res_tie_p2.total == 2
                    expected_tie = sorted([p_approved.id, p_editing.id], key=str)
                    assert [res_tie_p1.items[0].id, res_tie_p2.items[0].id] == expected_tie
        finally:
            app.dependency_overrides.clear()
            engine.dispose()
