"""轻量文章 AI 生成持久化 Job / Outbox ORM 映射（0086_article_ai_draft_jobs）。"""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Any

from sqlalchemy import (
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column
from sqlalchemy.schema import conv

from app.db import Base
from app.models.base import new_uuid


class ArticleAiDraftJob(Base):
    """基于产品 PUBLIC 资料发起系统 AI 生稿的持久化幂等任务与外部调用租约。"""

    __tablename__ = "article_ai_draft_jobs"
    __table_args__ = (
        UniqueConstraint("actor_id", "idempotency_key", name="uq_article_ai_jobs_actor_key"),
        CheckConstraint(
            "length(btrim(idempotency_key)) BETWEEN 1 AND 128",
            name=conv("ck_article_ai_jobs_key"),
        ),
        CheckConstraint(
            "request_hash ~ '^[0-9a-f]{64}$'",
            name=conv("ck_article_ai_jobs_request_hash"),
        ),
        CheckConstraint(
            "product_facts_revision >= 0",
            name=conv("ck_article_ai_jobs_facts_rev"),
        ),
        CheckConstraint(
            "jsonb_typeof(frozen_product_snapshot) = 'object' "
            "AND frozen_product_snapshot->>'facts_classification' = 'PUBLIC' "
            "AND jsonb_typeof(frozen_prompt_snapshot) = 'object' "
            "AND jsonb_typeof(frozen_model_snapshot) = 'object'",
            name=conv("ck_article_ai_jobs_public_snapshot"),
        ),
        CheckConstraint(
            "status IN ('RUNNING', 'COMPLETED', 'FAILED')",
            name=conv("ck_article_ai_jobs_status"),
        ),
        CheckConstraint(
            "provider_call_state IN ('NOT_STARTED', 'SENT', 'SUCCEEDED', 'FAILED', 'UNKNOWN')",
            name=conv("ck_article_ai_jobs_provider_state"),
        ),
        CheckConstraint("attempt_count >= 1", name=conv("ck_article_ai_jobs_attempts")),
        CheckConstraint(
            "(status = 'RUNNING' AND lease_token IS NOT NULL AND lease_expires_at IS NOT NULL) "
            "OR (status <> 'RUNNING' AND lease_token IS NULL AND lease_expires_at IS NULL)",
            name=conv("ck_article_ai_jobs_lease"),
        ),
        CheckConstraint(
            "(status = 'COMPLETED' AND article_id IS NOT NULL AND snapshot_id IS NOT NULL "
            "AND provider_call_state = 'SUCCEEDED' AND error_code IS NULL "
            "AND finished_at IS NOT NULL) OR (status <> 'COMPLETED')",
            name=conv("ck_article_ai_jobs_completed"),
        ),
        CheckConstraint(
            "(status = 'FAILED' AND error_code IS NOT NULL AND length(btrim(error_code)) > 0 "
            "AND finished_at IS NOT NULL) OR (status <> 'FAILED')",
            name=conv("ck_article_ai_jobs_failed"),
        ),
        CheckConstraint(
            "(response_duration_ms IS NULL OR response_duration_ms >= 0) "
            "AND (prompt_tokens IS NULL OR prompt_tokens >= 0) "
            "AND (completion_tokens IS NULL OR completion_tokens >= 0) "
            "AND (total_tokens IS NULL OR total_tokens >= 0)",
            name=conv("ck_article_ai_jobs_metrics"),
        ),
        CheckConstraint(
            "length(btrim(request_id)) BETWEEN 1 AND 128",
            name=conv("ck_article_ai_jobs_request_id"),
        ),
        Index("ix_article_ai_jobs_product", "product_id", text("created_at DESC")),
        Index(
            "ix_article_ai_jobs_running_lease",
            "lease_expires_at",
            "id",
            postgresql_where=text("status = 'RUNNING'"),
        ),
        Index(
            "ix_article_ai_jobs_article",
            "article_id",
            postgresql_where=text("article_id IS NOT NULL"),
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=new_uuid)
    actor_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("users.id", name="fk_article_ai_jobs_actor", ondelete="RESTRICT"),
        nullable=False,
    )
    idempotency_key: Mapped[str] = mapped_column(String(128), nullable=False)
    request_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    product_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("products.id", name="fk_article_ai_jobs_product", ondelete="RESTRICT"),
        nullable=False,
    )
    product_facts_revision: Mapped[int] = mapped_column(Integer, nullable=False)
    ai_channel_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("ai_channels.id", name="fk_article_ai_jobs_channel", ondelete="SET NULL"),
    )
    ai_model_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("ai_models.id", name="fk_article_ai_jobs_model", ondelete="SET NULL"),
    )
    platform_prompt_version_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey(
            "platform_prompt_versions.id",
            name="fk_article_ai_jobs_prompt",
            ondelete="SET NULL",
        ),
    )
    frozen_product_snapshot: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False)
    frozen_prompt_snapshot: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False)
    frozen_model_snapshot: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False)
    status: Mapped[str] = mapped_column(
        String(24), nullable=False, default="RUNNING", server_default="RUNNING"
    )
    provider_call_state: Mapped[str] = mapped_column(
        String(24), nullable=False, default="NOT_STARTED", server_default="NOT_STARTED"
    )
    lease_token: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    lease_expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    attempt_count: Mapped[int] = mapped_column(
        Integer, nullable=False, default=1, server_default="1"
    )
    article_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("articles.id", name="fk_article_ai_jobs_article", ondelete="RESTRICT"),
    )
    snapshot_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey(
            "article_ai_generation_snapshots.id",
            name="fk_article_ai_jobs_snapshot",
            ondelete="RESTRICT",
            use_alter=True,
        ),
    )
    provider_request_id: Mapped[str | None] = mapped_column(Text)
    response_duration_ms: Mapped[int | None] = mapped_column(Integer)
    prompt_tokens: Mapped[int | None] = mapped_column(Integer)
    completion_tokens: Mapped[int | None] = mapped_column(Integer)
    total_tokens: Mapped[int | None] = mapped_column(Integer)
    error_code: Mapped[str | None] = mapped_column(String(80))
    error_summary: Mapped[str | None] = mapped_column(Text)
    request_id: Mapped[str] = mapped_column(String(128), nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
