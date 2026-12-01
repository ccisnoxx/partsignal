"""0086 轻量文章 AI 生成持久化 Job/Outbox 故障注入、并发幂等与上下文复验 PG 集成测试。"""

from __future__ import annotations

import json
import os
import subprocess
import sys
import threading
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any
from uuid import UUID, uuid4

import pytest
from sqlalchemy import create_engine, func, select, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, sessionmaker

from app.config import settings
from app.errors import AppError
from app.models.ai_generation import AIChannel, AIModel
from app.models.article_ai_jobs import ArticleAiDraftJob
from app.models.articles import Article, ArticleAiGenerationSnapshot
from app.models.identity import User
from app.models.product_facts import Product
from app.schemas.articles import ArticleGenerateDraftRequest
from app.security import hash_password
from app.services import article_ai_draft as draft_service
from app.services import article_ai_jobs as job_service
from app.services.ai_provider import ChatCompletionResult
from app.services.credentials import CredentialCipher
from app.services.identity import delete_user
from tests.integration.test_identity_management import temporary_database

pytestmark = pytest.mark.integration
BACKEND_DIR = Path(__file__).resolve().parents[2]


class _CountingFakeProvider:
    def __init__(
        self,
        *,
        on_call: Any | None = None,
        response_payload: dict[str, Any] | None = None,
    ) -> None:
        self._lock = threading.Lock()
        self.calls = 0
        self._on_call = on_call
        self._payload = response_payload or {
            "title": "PS-OPA99 低功耗运放工业选型笔记",
            "summary": "基于 PUBLIC 公开资料整理的低功耗运放参数边界与选型参考。",
            "body_markdown": "# 选型指南\n\n典型静态电流 17uA，失调电压 10uV。",
            "tags": ["低功耗运放", "工业传感"],
        }

    def chat_completion(self, **_kwargs: Any) -> ChatCompletionResult:
        with self._lock:
            self.calls += 1
        if self._on_call is not None:
            self._on_call()
        return ChatCompletionResult(
            content=json.dumps(self._payload, ensure_ascii=False),
            provider_request_id="req-provider-0086",
            duration_ms=145,
            prompt_tokens=200,
            completion_tokens=150,
            total_tokens=350,
        )


def _seed_ai_draft_env(session_factory: sessionmaker[Session]) -> dict[str, UUID]:
    now = datetime.now(UTC)
    with session_factory() as db:
        admin = User(
            username="ai_job_admin",
            display_name="生稿管理员",
            password_hash=hash_password("AiJobAdmin123!"),
            account_type="ADMIN",
            is_active=True,
            must_change_password=False,
        )
        ops1 = User(
            username="ai_job_ops1",
            display_name="生稿运营一",
            password_hash=hash_password("AiJobOps12345!"),
            account_type="ENGINEER",
            is_active=True,
            must_change_password=False,
        )
        ops2 = User(
            username="ai_job_ops2",
            display_name="生稿运营二",
            password_hash=hash_password("AiJobOps12345!"),
            account_type="ENGINEER",
            is_active=True,
            must_change_password=False,
        )
        db.add_all([admin, ops1, ops2])
        db.flush()

        prod = Product(
            part_number="PS-OPA99",
            normalized_part_number="psopa99",
            brand="PartSignal",
            normalized_brand="partsignal",
            category="精密运放",
            status="ACTIVE",
            facts_body_markdown="# PS-OPA99 公开资料\n\n静态电流 17uA，工作温度 -40℃~85℃。",
            facts_classification="PUBLIC",
            facts_revision=1,
            source_owner="内部保密负责人",
            facts_source_reference="SECRET-PLM-001",
        )
        db.add(prod)
        db.flush()

        channel_id = uuid4()
        cipher = CredentialCipher(settings.ai_credential_encryption_key)
        channel = AIChannel(
            id=channel_id,
            name="测试文章生稿渠道",
            description="Durable Job 测试渠道",
            protocol_type="openai-compatible-chat-completions",
            provider_brand="OPENAI",
            base_url="https://api.example.invalid/v1",
            api_key_ciphertext=cipher.encrypt(
                "sk-test-key-0086", associated_data=f"ai_channel:{channel_id}:api_key"
            ),
            api_key_updated_at=now,
            timeout_seconds=30,
            is_enabled=True,
            created_by=admin.id,
        )
        db.add(channel)
        db.flush()

        model = AIModel(
            channel_id=channel.id,
            display_name="GPT-4o 测试",
            model_id="gpt-4o-test",
            request_parameters={"temperature": 0.2},
            is_enabled=True,
            test_status="PASSED",
            created_by=admin.id,
        )
        db.add(model)
        db.commit()
        return {
            "admin_id": admin.id,
            "ops1_id": ops1.id,
            "ops2_id": ops2.id,
            "product_id": prod.id,
            "channel_id": channel.id,
            "model_id": model.id,
        }


def test_0086_article_ai_draft_job_idempotency_concurrency_and_fault_injection(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """验证并发同键、同键异参、跨操作者隔离、调用后崩溃防重计费、租约超时与上下文漂移门禁。"""
    with temporary_database() as database_url:
        # 1. 验证 0086 降级禁止（55000）
        dg = subprocess.run(
            [sys.executable, "-m", "alembic", "downgrade", "0085_manual_phase2_reconcile"],
            cwd=BACKEND_DIR,
            env={**os.environ, "DATABASE_URL": database_url},
            capture_output=True,
            text=True,
            check=False,
        )
        assert dg.returncode != 0
        assert "is forbidden" in dg.stderr

        engine = create_engine(database_url)
        session_factory = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)
        try:
            ids = _seed_ai_draft_env(session_factory)
            base_payload = ArticleGenerateDraftRequest(
                product_id=ids["product_id"],
                ai_model_id=ids["model_id"],
                writing_goal="工业传感器前端选型指南",
                target_audience="硬件工程师",
                target_question="低功耗精密运放怎么选？",
                target_keywords=["低功耗运放"],
            )

            # 2. 并发同键竞争：仅 1 个请求触发外部 Provider，并发者获 409 AI_GENERATION_IN_PROGRESS
            provider_entered = threading.Event()
            release_provider = threading.Event()
            concurrent_provider = _CountingFakeProvider(
                on_call=lambda: (
                    provider_entered.set(),
                    release_provider.wait(timeout=10),
                )
            )

            def _call_first() -> Any:
                with session_factory() as db:
                    actor = db.get(User, ids["ops1_id"])
                    assert actor is not None
                    return draft_service.generate_article_draft_from_product(
                        db,
                        payload=base_payload,
                        actor=actor,
                        idempotency_key="race-key-001",
                        request_id="req-race-1",
                        provider=concurrent_provider,  # type: ignore[arg-type]
                    )

            def _call_second() -> AppError:
                assert provider_entered.wait(timeout=10), "首个请求未进入外部调用"
                try:
                    with session_factory() as db:
                        actor = db.get(User, ids["ops1_id"])
                        assert actor is not None
                        draft_service.generate_article_draft_from_product(
                            db,
                            payload=base_payload,
                            actor=actor,
                            idempotency_key="race-key-001",
                            request_id="req-race-2",
                            provider=concurrent_provider,  # type: ignore[arg-type]
                        )
                    raise AssertionError("并发同键请求必须被 409 拒绝")
                except AppError as err:
                    return err
                finally:
                    release_provider.set()

            with ThreadPoolExecutor(max_workers=2) as pool:
                fut1 = pool.submit(_call_first)
                fut2 = pool.submit(_call_second)
                conflict_err = fut2.result(timeout=15)
                art1 = fut1.result(timeout=15)

            assert conflict_err.status_code == 409
            assert conflict_err.code == "AI_GENERATION_IN_PROGRESS"
            assert concurrent_provider.calls == 1

            # 3. 同操作者同键同参重放直接返回原文章，不再调外部模型
            replay_provider = _CountingFakeProvider()
            with session_factory() as db:
                actor1 = db.get(User, ids["ops1_id"])
                assert actor1 is not None
                replayed = draft_service.generate_article_draft_from_product(
                    db,
                    payload=base_payload,
                    actor=actor1,
                    idempotency_key="race-key-001",
                    request_id="req-replay-1",
                    provider=replay_provider,  # type: ignore[arg-type]
                )
            assert replayed.id == art1.id
            assert replay_provider.calls == 0

            # 4. 同键异参必须返回 409 IDEMPOTENCY_CONFLICT
            diff_payload = base_payload.model_copy(update={"writing_goal": "完全不同的写作目标"})
            with session_factory() as db:
                actor1 = db.get(User, ids["ops1_id"])
                assert actor1 is not None
                with pytest.raises(AppError) as diff_err:
                    draft_service.generate_article_draft_from_product(
                        db,
                        payload=diff_payload,
                        actor=actor1,
                        idempotency_key="race-key-001",
                        request_id="req-conflict-1",
                        provider=replay_provider,  # type: ignore[arg-type]
                    )
            assert diff_err.value.status_code == 409
            assert diff_err.value.code == "IDEMPOTENCY_CONFLICT"
            assert replay_provider.calls == 0

            # 5. 不同操作者使用相同幂等键相互独立，且快照绑定 job_id
            ops2_provider = _CountingFakeProvider()
            with session_factory() as db:
                actor2 = db.get(User, ids["ops2_id"])
                assert actor2 is not None
                art2 = draft_service.generate_article_draft_from_product(
                    db,
                    payload=base_payload,
                    actor=actor2,
                    idempotency_key="race-key-001",
                    request_id="req-ops2-1",
                    provider=ops2_provider,  # type: ignore[arg-type]
                )
            assert art2.id != art1.id
            assert ops2_provider.calls == 1

            with session_factory() as db:
                job1 = db.scalar(
                    select(ArticleAiDraftJob).where(
                        ArticleAiDraftJob.actor_id == ids["ops1_id"],
                        ArticleAiDraftJob.idempotency_key == "race-key-001",
                    )
                )
                assert job1 is not None
                assert job1.status == "COMPLETED"
                assert job1.provider_call_state == "SUCCEEDED"
                assert job1.article_id == art1.id
                snap1 = db.scalar(
                    select(ArticleAiGenerationSnapshot).where(
                        ArticleAiGenerationSnapshot.job_id == job1.id
                    )
                )
                assert snap1 is not None and snap1.id == job1.snapshot_id

                # 终态 COMPLETED 任务不可被修改或删除
                with pytest.raises(IntegrityError):
                    db.execute(
                        text("UPDATE article_ai_draft_jobs SET status = 'RUNNING' WHERE id = :id"),
                        {"id": job1.id},
                    )
                db.rollback()

            # 6. Provider 返回后落库崩溃故障注入：任务收敛为 FAILED/UNKNOWN，重试拒绝且不再计费
            crash_provider = _CountingFakeProvider()
            real_persist = job_service._persist_generated_article

            def _boom(*_args: Any, **_kwargs: Any) -> UUID:
                raise RuntimeError("injected persistence crash after provider return")

            monkeypatch.setattr(job_service, "_persist_generated_article", _boom)
            with session_factory() as db:
                actor1 = db.get(User, ids["ops1_id"])
                assert actor1 is not None
                with pytest.raises(RuntimeError, match="injected persistence crash"):
                    draft_service.generate_article_draft_from_product(
                        db,
                        payload=base_payload,
                        actor=actor1,
                        idempotency_key="crash-after-provider-key",
                        request_id="req-crash-1",
                        provider=crash_provider,  # type: ignore[arg-type]
                    )
            monkeypatch.setattr(job_service, "_persist_generated_article", real_persist)
            assert crash_provider.calls == 1

            with session_factory() as db:
                actor1 = db.get(User, ids["ops1_id"])
                assert actor1 is not None
                with pytest.raises(AppError) as retry_err:
                    draft_service.generate_article_draft_from_product(
                        db,
                        payload=base_payload,
                        actor=actor1,
                        idempotency_key="crash-after-provider-key",
                        request_id="req-crash-retry",
                        provider=crash_provider,  # type: ignore[arg-type]
                    )
            assert retry_err.value.status_code == 409
            assert retry_err.value.code == "AI_PERSISTENCE_FAILED"
            assert crash_provider.calls == 1

            # 7. 硬崩溃租约超时恢复：RUNNING+SENT 租约过期后重试收敛为 FAILED/UNKNOWN，不重调模型
            with session_factory() as db:
                stale_job = ArticleAiDraftJob(
                    actor_id=ids["ops1_id"],
                    idempotency_key="expired-lease-key",
                    request_hash=job_service.compute_article_draft_request_hash(base_payload),
                    product_id=ids["product_id"],
                    product_facts_revision=1,
                    ai_channel_id=ids["channel_id"],
                    ai_model_id=ids["model_id"],
                    frozen_product_snapshot={"facts_classification": "PUBLIC"},
                    frozen_prompt_snapshot={},
                    frozen_model_snapshot={},
                    status="RUNNING",
                    provider_call_state="SENT",
                    lease_token=UUID("11111111-1111-4111-8111-111111111111"),
                    lease_expires_at=datetime.now(UTC) - timedelta(minutes=5),
                    attempt_count=1,
                    request_id="req-hard-crash",
                )
                db.add(stale_job)
                db.commit()
                stale_id = stale_job.id

            stale_provider = _CountingFakeProvider()
            with session_factory() as db:
                actor1 = db.get(User, ids["ops1_id"])
                assert actor1 is not None
                with pytest.raises(AppError) as stale_err:
                    draft_service.generate_article_draft_from_product(
                        db,
                        payload=base_payload,
                        actor=actor1,
                        idempotency_key="expired-lease-key",
                        request_id="req-stale-retry",
                        provider=stale_provider,  # type: ignore[arg-type]
                    )
            assert stale_err.value.status_code == 409
            assert stale_err.value.code == "AI_GENERATION_UNKNOWN_OUTCOME"
            assert stale_provider.calls == 0
            with session_factory() as db:
                stale_after = db.get(ArticleAiDraftJob, stale_id)
                assert stale_after is not None
                assert stale_after.status == "FAILED"
                assert stale_after.provider_call_state == "UNKNOWN"

            # 8. 调用期间上下文漂移复验：facts_revision 变化与降级非 PUBLIC 均阻断落库
            before_articles = 0
            with session_factory() as db:
                before_articles = int(db.scalar(select(func.count(Article.id))) or 0)

            def _bump_facts_rev() -> None:
                with session_factory() as mut_db:
                    prod = mut_db.get(Product, ids["product_id"])
                    assert prod is not None
                    prod.facts_revision += 1
                    mut_db.commit()

            drift_provider = _CountingFakeProvider(on_call=_bump_facts_rev)
            with session_factory() as db:
                actor1 = db.get(User, ids["ops1_id"])
                assert actor1 is not None
                with pytest.raises(AppError) as drift_err:
                    draft_service.generate_article_draft_from_product(
                        db,
                        payload=base_payload,
                        actor=actor1,
                        idempotency_key="drift-facts-rev-key",
                        request_id="req-drift-rev",
                        provider=drift_provider,  # type: ignore[arg-type]
                    )
            assert drift_err.value.status_code == 409
            assert drift_err.value.code == "AI_CONTEXT_CHANGED"

            def _downgrade_classification() -> None:
                with session_factory() as mut_db:
                    prod = mut_db.get(Product, ids["product_id"])
                    assert prod is not None
                    prod.facts_classification = "INTERNAL"
                    mut_db.commit()

            downgrade_provider = _CountingFakeProvider(on_call=_downgrade_classification)
            with session_factory() as db:
                actor1 = db.get(User, ids["ops1_id"])
                assert actor1 is not None
                with pytest.raises(AppError) as cls_err:
                    draft_service.generate_article_draft_from_product(
                        db,
                        payload=base_payload,
                        actor=actor1,
                        idempotency_key="drift-classification-key",
                        request_id="req-drift-cls",
                        provider=downgrade_provider,  # type: ignore[arg-type]
                    )
            assert cls_err.value.status_code == 409
            assert cls_err.value.code == "AI_DATA_CLASSIFICATION_FORBIDDEN"

            with session_factory() as db:
                after_articles = int(db.scalar(select(func.count(Article.id))) or 0)
                assert after_articles == before_articles

            # 9. USER_IN_USE 覆盖 article_ai_draft_jobs.actor_id（仅有失败任务的用户不可删除）
            with session_factory() as db:
                only_job_user = User(
                    username="only_ai_job_user",
                    display_name="仅生稿任务用户",
                    password_hash=hash_password("OnlyJobUser123!"),
                    account_type="ENGINEER",
                    is_active=False,
                    must_change_password=False,
                )
                db.add(only_job_user)
                db.flush()
                now = datetime.now(UTC)
                db.add(
                    ArticleAiDraftJob(
                        actor_id=only_job_user.id,
                        idempotency_key="only-job-user-key",
                        request_hash="a" * 64,
                        product_id=ids["product_id"],
                        product_facts_revision=2,
                        frozen_product_snapshot={"facts_classification": "PUBLIC"},
                        frozen_prompt_snapshot={},
                        frozen_model_snapshot={},
                        status="FAILED",
                        provider_call_state="FAILED",
                        attempt_count=1,
                        error_code="AI_PROVIDER_ERROR",
                        error_summary="测试失败任务",
                        request_id="req-only-job-user",
                        created_at=now,
                        updated_at=now,
                        finished_at=now,
                    )
                )
                db.commit()
                target_user_id = only_job_user.id

            with session_factory() as db:
                admin = db.get(User, ids["admin_id"])
                assert admin is not None
                with pytest.raises(AppError) as del_err:
                    delete_user(
                        db=db,
                        user_id=target_user_id,
                        expected_revision=0,
                        actor=admin,
                        request_id="req-del-job-user",
                    )
                assert del_err.value.status_code == 409
                assert del_err.value.code == "USER_IN_USE"
        finally:
            engine.dispose()
