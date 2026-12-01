"""轻量文章 AI 生成持久化 Job / Outbox 状态机。

顺序固定为：
1. 持久化冻结请求与幂等身份（actor_id + idempotency_key + request_hash）并 commit；
2. 无数据库事务持有期间调用外部 AI Provider 并校验严格四字段草稿；
3. 重新锁定 Job，校验产品/分级/修订号/模型/渠道/提示词未漂移后幂等落库。
"""

from __future__ import annotations

import hashlib
import json
import uuid
from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any

from pydantic import ValidationError
from sqlalchemy import func, select
from sqlalchemy.exc import DBAPIError, IntegrityError
from sqlalchemy.orm import Session

from app.audit import append_audit
from app.audit_types import AuditEntry, AuditModule, AuditOutcome
from app.config import settings
from app.errors import AppError, not_found
from app.models.ai_generation import AIChannel, AIModel
from app.models.article_ai_jobs import ArticleAiDraftJob
from app.models.articles import Article, ArticleAiGenerationSnapshot, ArticleRevision
from app.models.identity import User
from app.models.product_facts import Product
from app.schemas.articles import ArticleDetail, ArticleGenerateDraftRequest
from app.schemas.common import AccountType
from app.schemas.geo_files import GeneratedDraft
from app.services.ai_configuration import (
    build_snapshot_request_headers,
    request_credentials,
    require_supported_protocol,
)
from app.services.ai_provider import AIProvider, ChatCompletionResult
from app.services.articles import article_content_hash, get_article_detail
from app.services.cost_accounting import compute_frozen_ai_cost
from app.services.current_actor import current_actor_command

_MIN_LEASE_SECONDS = 120
_LEASE_BUFFER_SECONDS = 60
_UNKNOWN_PROVIDER_CODES = frozenset(
    {
        "AI_PROVIDER_TIMEOUT",
        "AI_PROVIDER_UNAVAILABLE",
        "AI_CONNECTION_FAILED",
        "AI_TIMEOUT",
    }
)


@dataclass(frozen=True)
class ResolvedPromptTemplate:
    prompt_version_id: uuid.UUID | None
    prompt_name: str | None
    prompt_version: int | None
    system_prompt: str


@dataclass(frozen=True)
class PreparedDraftJob:
    job_id: uuid.UUID
    lease_token: uuid.UUID
    product_id: uuid.UUID
    product_facts_revision: int
    facts_markdown: str
    prompt_version_id: uuid.UUID | None
    system_prompt: str
    user_prompt: str
    messages: list[dict[str, str]]
    channel_id: uuid.UUID
    channel_base_url: str
    channel_timeout_seconds: int
    model_pk: uuid.UUID
    model_id: str
    request_parameters: dict[str, Any]
    api_key: str
    headers: dict[str, str]


def compute_article_draft_request_hash(payload: ArticleGenerateDraftRequest) -> str:
    canonical = {
        "product_id": str(payload.product_id),
        "ai_model_id": str(payload.ai_model_id),
        "platform_prompt_version_id": (
            str(payload.platform_prompt_version_id)
            if payload.platform_prompt_version_id is not None
            else None
        ),
        "platform_profile_id": (
            str(payload.platform_profile_id) if payload.platform_profile_id is not None else None
        ),
        "writing_goal": payload.writing_goal.strip(),
        "target_audience": payload.target_audience.strip(),
        "target_question": payload.target_question.strip(),
        "target_keywords": list(payload.target_keywords),
    }
    encoded = json.dumps(canonical, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
    return hashlib.sha256(encoded.encode("utf-8")).hexdigest()


def _is_actor_key_conflict(error: IntegrityError) -> bool:
    orig = error.orig
    return (
        getattr(orig, "sqlstate", None) == "23505"
        and getattr(getattr(orig, "diag", None), "constraint_name", None)
        == "uq_article_ai_jobs_actor_key"
    )


def _db_now(db: Session) -> datetime:
    now = db.scalar(select(func.clock_timestamp()))
    assert isinstance(now, datetime)
    return now.astimezone(UTC)


def _handle_existing_job(
    db: Session,
    job: ArticleAiDraftJob,
    *,
    request_hash: str,
    now: datetime,
) -> uuid.UUID:
    if job.request_hash != request_hash:
        raise AppError(
            "IDEMPOTENCY_CONFLICT",
            "同一 Idempotency-Key 不能用于不同生成参数，请更换新的幂等键",
            409,
        )
    if job.status == "COMPLETED" and job.article_id is not None:
        return job.article_id
    if job.status == "RUNNING":
        if job.lease_expires_at is not None and job.lease_expires_at > now:
            raise AppError(
                "AI_GENERATION_IN_PROGRESS",
                "相同幂等键的 AI 生稿请求正在执行中，请勿重复提交",
                409,
            )
        # 租约已过期且外部调用已标记 SENT：结果未知，终止该幂等键以杜绝重复计费。
        job.status = "FAILED"
        job.provider_call_state = "UNKNOWN"
        job.lease_token = None
        job.lease_expires_at = None
        job.error_code = "AI_GENERATION_UNKNOWN_OUTCOME"
        job.error_summary = (
            "上次外部 AI 生稿调用异常中断且结果未知；"
            "为避免重复计费已终止该幂等键，请确认后更换新幂等键重试"
        )
        job.updated_at = now
        job.finished_at = now
        db.commit()
        raise AppError("AI_GENERATION_UNKNOWN_OUTCOME", job.error_summary, 409)
    raise AppError(
        job.error_code or "AI_GENERATION_FAILED",
        job.error_summary or "该幂等键对应的 AI 生稿任务已失败，请更换新的幂等键重试",
        409,
    )


def _acquire_or_replay_job(
    db: Session,
    *,
    payload: ArticleGenerateDraftRequest,
    actor: User,
    idempotency_key: str,
    request_id: str,
    require_public_material: Callable[[Product], str],
    resolve_prompt: Callable[..., ResolvedPromptTemplate],
    build_user_prompt: Callable[..., str],
) -> tuple[uuid.UUID | None, PreparedDraftJob | None]:
    request_hash = compute_article_draft_request_hash(payload)
    try:
        with current_actor_command(
            db, actor, allowed=(AccountType.ADMIN, AccountType.ENGINEER)
        ) as cur:
            now = _db_now(db)
            existing = db.scalar(
                select(ArticleAiDraftJob)
                .where(
                    ArticleAiDraftJob.actor_id == cur.id,
                    ArticleAiDraftJob.idempotency_key == idempotency_key,
                )
                .with_for_update()
            )
            if existing is not None:
                article_id = _handle_existing_job(db, existing, request_hash=request_hash, now=now)
                db.rollback()
                return article_id, None

            legacy_snap = db.scalar(
                select(ArticleAiGenerationSnapshot).where(
                    ArticleAiGenerationSnapshot.created_by == cur.id,
                    ArticleAiGenerationSnapshot.idempotency_key == idempotency_key,
                )
            )
            if legacy_snap is not None:
                db.rollback()
                return legacy_snap.article_id, None

            product = db.scalar(
                select(Product).where(Product.id == payload.product_id).with_for_update(read=True)
            )
            if product is None:
                raise not_found("产品")
            facts_markdown = require_public_material(product)

            prompt_tpl = resolve_prompt(
                db,
                prompt_version_id=payload.platform_prompt_version_id,
                platform_profile_id=payload.platform_profile_id,
            )
            model = db.get(AIModel, payload.ai_model_id)
            if model is None:
                raise not_found("AI 模型")
            channel = db.get(AIChannel, model.channel_id)
            if (
                channel is None
                or not channel.is_enabled
                or not model.is_enabled
                or model.test_status != "PASSED"
            ):
                raise AppError(
                    "AI_CONFIGURATION_DISABLED",
                    "所选 AI 渠道或模型当前未启用或未通过测试",
                    409,
                )
            require_supported_protocol(channel.protocol_type)

            user_prompt = (
                build_user_prompt(
                    product,
                    facts_markdown=facts_markdown,
                    writing_goal=payload.writing_goal,
                    target_audience=payload.target_audience,
                    target_question=payload.target_question,
                )
                + "\n\n请仅输出单个 JSON 对象，包含字段："
                '{"title": "...", "summary": "...", "body_markdown": "...", "tags": ["..."]}。'
            )
            messages = [
                {"role": "system", "content": prompt_tpl.system_prompt},
                {"role": "user", "content": user_prompt},
            ]
            api_key, current_headers = request_credentials(
                db, channel, sensitive_header_names=None
            )
            headers = build_snapshot_request_headers({}, [], current_headers)

            lease_token = uuid.uuid4()
            lease_seconds = max(channel.timeout_seconds + _LEASE_BUFFER_SECONDS, _MIN_LEASE_SECONDS)
            job = ArticleAiDraftJob(
                actor_id=cur.id,
                idempotency_key=idempotency_key,
                request_hash=request_hash,
                product_id=product.id,
                product_facts_revision=product.facts_revision,
                ai_channel_id=channel.id,
                ai_model_id=model.id,
                platform_prompt_version_id=prompt_tpl.prompt_version_id,
                frozen_product_snapshot={
                    "product_id": str(product.id),
                    "brand": product.brand,
                    "part_number": product.part_number,
                    "category": product.category,
                    "facts_revision": product.facts_revision,
                    "facts_classification": "PUBLIC",
                    "facts_markdown": facts_markdown,
                },
                frozen_prompt_snapshot={
                    "prompt_version_id": (
                        str(prompt_tpl.prompt_version_id)
                        if prompt_tpl.prompt_version_id is not None
                        else None
                    ),
                    "prompt_name": prompt_tpl.prompt_name,
                    "prompt_version": prompt_tpl.prompt_version,
                    "platform_profile_id": (
                        str(payload.platform_profile_id)
                        if payload.platform_profile_id is not None
                        else None
                    ),
                    "system_prompt": prompt_tpl.system_prompt,
                    "rendered_messages": messages,
                },
                frozen_model_snapshot={
                    "channel_id": str(channel.id),
                    "channel_name": channel.name,
                    "protocol_type": channel.protocol_type,
                    "timeout_seconds": channel.timeout_seconds,
                    "ai_model_id": str(model.id),
                    "model_id": model.model_id,
                    "display_name": model.display_name,
                    "request_parameters": dict(model.request_parameters),
                },
                status="RUNNING",
                provider_call_state="SENT",
                lease_token=lease_token,
                lease_expires_at=now + timedelta(seconds=lease_seconds),
                attempt_count=1,
                request_id=(request_id or "article-ai-draft").strip()[:128] or "article-ai-draft",
                created_at=now,
                updated_at=now,
            )
            db.add(job)
            db.commit()
            return None, PreparedDraftJob(
                job_id=job.id,
                lease_token=lease_token,
                product_id=product.id,
                product_facts_revision=product.facts_revision,
                facts_markdown=facts_markdown,
                prompt_version_id=prompt_tpl.prompt_version_id,
                system_prompt=prompt_tpl.system_prompt,
                user_prompt=user_prompt,
                messages=messages,
                channel_id=channel.id,
                channel_base_url=channel.base_url,
                channel_timeout_seconds=channel.timeout_seconds,
                model_pk=model.id,
                model_id=model.model_id,
                request_parameters=dict(model.request_parameters),
                api_key=api_key,
                headers=headers,
            )
    except IntegrityError as error:
        if not _is_actor_key_conflict(error):
            raise
        db.rollback()
        with current_actor_command(
            db, actor, allowed=(AccountType.ADMIN, AccountType.ENGINEER)
        ) as cur:
            now = _db_now(db)
            winner = db.scalar(
                select(ArticleAiDraftJob)
                .where(
                    ArticleAiDraftJob.actor_id == cur.id,
                    ArticleAiDraftJob.idempotency_key == idempotency_key,
                )
                .with_for_update()
            )
            if winner is None:
                raise
            article_id = _handle_existing_job(db, winner, request_hash=request_hash, now=now)
            db.rollback()
            return article_id, None


def _mark_job_failed(
    db: Session,
    *,
    job_id: uuid.UUID,
    lease_token: uuid.UUID,
    provider_call_state: str,
    error_code: str,
    error_summary: str,
    completion: ChatCompletionResult | None = None,
) -> None:
    try:
        db.rollback()
        job = db.scalar(
            select(ArticleAiDraftJob).where(ArticleAiDraftJob.id == job_id).with_for_update()
        )
        if job is None or job.status != "RUNNING" or job.lease_token != lease_token:
            db.rollback()
            return
        now = _db_now(db)
        job.status = "FAILED"
        job.provider_call_state = provider_call_state
        job.lease_token = None
        job.lease_expires_at = None
        job.error_code = error_code[:80]
        job.error_summary = error_summary[:1000]
        if completion is not None:
            job.provider_request_id = completion.provider_request_id
            job.response_duration_ms = completion.duration_ms
            job.prompt_tokens = completion.prompt_tokens
            job.completion_tokens = completion.completion_tokens
            job.total_tokens = completion.total_tokens
        job.updated_at = now
        job.finished_at = now
        db.commit()
    except DBAPIError:
        db.rollback()


def _persist_generated_article(
    db: Session,
    *,
    job: ArticleAiDraftJob,
    prepared: PreparedDraftJob,
    payload: ArticleGenerateDraftRequest,
    draft: GeneratedDraft,
    completion: ChatCompletionResult,
    model: AIModel,
    actor: User,
    request_id: str,
    now: datetime,
) -> uuid.UUID:
    cost_amount, cost_currency = compute_frozen_ai_cost(
        model,
        prompt_tokens=completion.prompt_tokens,
        completion_tokens=completion.completion_tokens,
    )
    keywords = list(dict.fromkeys([*payload.target_keywords, *draft.tags]))[:50]
    article = Article(
        product_id=prepared.product_id,
        title=draft.title.strip(),
        summary=draft.summary.strip(),
        body_markdown=draft.body_markdown,
        target_keywords=keywords,
        origin_type="SYSTEM_AI",
        external_model_name=None,
        status="DRAFT",
        current_revision=1,
        revision=0,
        owner_id=actor.id,
        created_by=actor.id,
        updated_by=actor.id,
        created_at=now,
        updated_at=now,
    )
    db.add(article)
    db.flush()
    rev = ArticleRevision(
        article_id=article.id,
        revision_no=1,
        title=article.title,
        summary=article.summary,
        body_markdown=article.body_markdown,
        content_hash=article_content_hash(article.title, article.summary, article.body_markdown),
        change_summary="系统 AI 基于 PUBLIC 产品资料生成草稿",
        created_by=actor.id,
        created_at=now,
    )
    db.add(rev)
    db.flush()
    snap = ArticleAiGenerationSnapshot(
        article_id=article.id,
        article_revision_id=rev.id,
        product_id=prepared.product_id,
        idempotency_key=job.idempotency_key,
        job_id=job.id,
        product_facts_classification="PUBLIC",
        product_facts_markdown_snapshot=prepared.facts_markdown,
        prompt_template_version_id=prepared.prompt_version_id,
        rendered_messages_snapshot=prepared.messages,
        ai_channel_id=prepared.channel_id,
        ai_model_id=prepared.model_pk,
        provider_model_snapshot=prepared.model_id,
        cost_amount=cost_amount,
        cost_currency=cost_currency,
        created_by=actor.id,
        created_at=now,
    )
    db.add(snap)
    db.flush()

    job.status = "COMPLETED"
    job.provider_call_state = "SUCCEEDED"
    job.lease_token = None
    job.lease_expires_at = None
    job.article_id = article.id
    job.snapshot_id = snap.id
    job.provider_request_id = completion.provider_request_id
    job.response_duration_ms = completion.duration_ms
    job.prompt_tokens = completion.prompt_tokens
    job.completion_tokens = completion.completion_tokens
    job.total_tokens = completion.total_tokens
    job.error_code = None
    job.error_summary = None
    job.updated_at = now
    job.finished_at = now
    append_audit(
        db,
        AuditEntry(
            actor_id=actor.id,
            business_module=AuditModule.CONTENT_PRODUCTION,
            action="article.ai_draft_generated",
            target_type="Article",
            target_id=article.id,
            request_id=request_id,
            outcome=AuditOutcome.SUCCESS,
            result_message="已通过系统 AI 生成轻量文章草稿并保存追溯快照",
            details={
                "facts": {
                    "product_id": str(prepared.product_id),
                    "model_id": prepared.model_id,
                    "job_id": str(job.id),
                    "snapshot_id": str(snap.id),
                }
            },
        ),
    )
    return article.id


def _finalize_job_after_provider(
    db: Session,
    *,
    prepared: PreparedDraftJob,
    payload: ArticleGenerateDraftRequest,
    draft: GeneratedDraft,
    completion: ChatCompletionResult,
    actor: User,
    request_id: str,
    resolve_prompt: Callable[..., ResolvedPromptTemplate],
) -> uuid.UUID:
    with current_actor_command(
        db, actor, allowed=(AccountType.ADMIN, AccountType.ENGINEER)
    ) as cur:
        job = db.scalar(
            select(ArticleAiDraftJob)
            .where(ArticleAiDraftJob.id == prepared.job_id)
            .with_for_update()
        )
        if job is None:
            raise AppError("AI_GENERATION_LEASE_LOST", "AI 生稿任务记录缺失", 409)
        if job.status == "COMPLETED" and job.article_id is not None:
            db.rollback()
            return job.article_id
        if job.status != "RUNNING" or job.lease_token != prepared.lease_token:
            raise AppError(
                "AI_GENERATION_LEASE_LOST",
                "AI 生稿任务租约已失效，请检查结果后更换新幂等键",
                409,
            )

        now = _db_now(db)
        product = db.scalar(
            select(Product).where(Product.id == prepared.product_id).with_for_update(read=True)
        )
        if product is None or product.status != "ACTIVE":
            raise AppError(
                "AI_CONTEXT_CHANGED",
                "生成期间产品已被停用或删除，本次草稿未落库",
                409,
            )
        if product.facts_classification != "PUBLIC":
            raise AppError(
                "AI_DATA_CLASSIFICATION_FORBIDDEN",
                "生成期间产品资料已不再是 PUBLIC 分级，本次草稿未落库",
                409,
            )
        if product.facts_revision != prepared.product_facts_revision:
            raise AppError(
                "AI_CONTEXT_CHANGED",
                "生成期间产品资料已更新（facts_revision 变化），"
                "请确认最新资料后使用新幂等键重新生成",
                409,
            )

        model = db.get(AIModel, prepared.model_pk)
        channel = db.get(AIChannel, prepared.channel_id)
        if (
            model is None
            or channel is None
            or not channel.is_enabled
            or not model.is_enabled
            or model.test_status != "PASSED"
        ):
            raise AppError(
                "AI_CONFIGURATION_DISABLED",
                "生成期间所选 AI 渠道或模型已被停用或失效，本次草稿未落库",
                409,
            )
        require_supported_protocol(channel.protocol_type)

        try:
            current_prompt = resolve_prompt(
                db,
                prompt_version_id=payload.platform_prompt_version_id,
                platform_profile_id=payload.platform_profile_id,
            )
        except AppError:
            raise AppError(
                "AI_CONTEXT_CHANGED",
                "生成期间所选提示词或平台档案已失效，请更换新幂等键重新生成",
                409,
            ) from None
        if (
            current_prompt.prompt_version_id != prepared.prompt_version_id
            or current_prompt.system_prompt != prepared.system_prompt
        ):
            raise AppError(
                "AI_CONTEXT_CHANGED",
                "生成期间目标平台或提示词版本已变更，请更换新幂等键重新生成",
                409,
            )

        article_id = _persist_generated_article(
            db,
            job=job,
            prepared=prepared,
            payload=payload,
            draft=draft,
            completion=completion,
            model=model,
            actor=cur,
            request_id=request_id,
            now=now,
        )
        db.commit()
        return article_id


def execute_durable_article_draft_job(
    db: Session,
    *,
    payload: ArticleGenerateDraftRequest,
    actor: User,
    idempotency_key: str,
    request_id: str,
    require_public_material: Callable[[Product], str],
    resolve_prompt: Callable[..., ResolvedPromptTemplate],
    build_user_prompt: Callable[..., str],
    provider: AIProvider | None = None,
) -> ArticleDetail:
    """持久化 Job 方式执行轻量文章 AI 生稿。"""
    replayed_article_id, prepared = _acquire_or_replay_job(
        db,
        payload=payload,
        actor=actor,
        idempotency_key=idempotency_key,
        request_id=request_id,
        require_public_material=require_public_material,
        resolve_prompt=resolve_prompt,
        build_user_prompt=build_user_prompt,
    )
    if replayed_article_id is not None:
        return get_article_detail(db, replayed_article_id)
    assert prepared is not None

    client = provider or AIProvider(allow_local_http=settings.ai_allow_local_http)
    try:
        completion = client.chat_completion(
            base_url=prepared.channel_base_url,
            api_key=prepared.api_key,
            headers=prepared.headers,
            timeout_seconds=prepared.channel_timeout_seconds,
            model_id=prepared.model_id,
            request_parameters=prepared.request_parameters,
            messages=[
                {"role": "system", "content": prepared.system_prompt},
                {"role": "user", "content": prepared.user_prompt},
            ],
        )
    except AppError as error:
        call_state = "UNKNOWN" if error.code in _UNKNOWN_PROVIDER_CODES else "FAILED"
        _mark_job_failed(
            db,
            job_id=prepared.job_id,
            lease_token=prepared.lease_token,
            provider_call_state=call_state,
            error_code=error.code,
            error_summary=error.message,
        )
        raise
    except Exception:
        _mark_job_failed(
            db,
            job_id=prepared.job_id,
            lease_token=prepared.lease_token,
            provider_call_state="UNKNOWN",
            error_code="AI_PROVIDER_ERROR",
            error_summary="外部 AI 调用异常中断，结果未知；请确认后更换新幂等键重试",
        )
        raise

    try:
        parsed_raw = json.loads(completion.content)
        draft = GeneratedDraft.model_validate(parsed_raw)
    except (json.JSONDecodeError, ValidationError):
        _mark_job_failed(
            db,
            job_id=prepared.job_id,
            lease_token=prepared.lease_token,
            provider_call_state="SUCCEEDED",
            error_code="AI_RESPONSE_INVALID",
            error_summary="模型响应不符合严格四字段 JSON 草稿格式",
            completion=completion,
        )
        raise AppError(
            "AI_RESPONSE_INVALID", "模型响应不符合严格四字段 JSON 草稿格式", 502
        ) from None

    try:
        article_id = _finalize_job_after_provider(
            db,
            prepared=prepared,
            payload=payload,
            draft=draft,
            completion=completion,
            actor=actor,
            request_id=request_id,
            resolve_prompt=resolve_prompt,
        )
    except AppError as error:
        if error.code != "AI_GENERATION_LEASE_LOST":
            _mark_job_failed(
                db,
                job_id=prepared.job_id,
                lease_token=prepared.lease_token,
                provider_call_state="SUCCEEDED",
                error_code=error.code,
                error_summary=error.message,
                completion=completion,
            )
        raise
    except Exception:
        _mark_job_failed(
            db,
            job_id=prepared.job_id,
            lease_token=prepared.lease_token,
            provider_call_state="UNKNOWN",
            error_code="AI_PERSISTENCE_FAILED",
            error_summary=(
                "外部 AI 已返回草稿但落库异常中断；为避免重复计费已终止该幂等键，请更换新幂等键重试"
            ),
            completion=completion,
        )
        raise
    return get_article_detail(db, article_id)
