"""身份、会话与审计 ORM 映射。"""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Any

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship
from sqlalchemy.schema import conv

from app.db import Base
from app.models.base import new_uuid


class User(Base):
    """内部账号；业务权限仅由账号类型决定。"""

    __tablename__ = "users"
    __table_args__ = (
        CheckConstraint(
            "account_type IN ('ADMIN', 'ENGINEER', 'VIEWER')",
            name=conv("ck_users_account_type"),
        ),
    )
    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=new_uuid)
    username: Mapped[str] = mapped_column(String(100), unique=True, nullable=False)
    display_name: Mapped[str] = mapped_column(String(200), nullable=False)
    password_hash: Mapped[str] = mapped_column(Text, nullable=False)
    account_type: Mapped[str] = mapped_column(String(24), nullable=False, default="ENGINEER")
    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    must_change_password: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    revision: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )


class SessionRecord(Base):
    """可撤销的服务端登录会话。"""

    __tablename__ = "sessions"
    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=new_uuid)
    token_hash: Mapped[str] = mapped_column(String(64), unique=True, nullable=False)
    csrf_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    last_seen_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    user: Mapped[User] = relationship(lazy="joined")


class AuditLog(Base):
    """追加式关键业务审计记录。"""

    __tablename__ = "audit_logs"
    __table_args__ = (
        CheckConstraint(
            "business_module IN "
            "('IDENTITY', 'PRODUCT_FACTS', 'CONTENT_PLANNING', 'CONTENT_PRODUCTION', "
            "'CONTENT_REVIEW', 'PUBLICATION', 'GEO_OBSERVATION', 'CONFIGURATION', "
            "'FILE_MANAGEMENT')",
            name="ck_audit_logs_business_module",
        ),
        CheckConstraint(
            "outcome IN ('SUCCESS', 'FAILED', 'DENIED')",
            name="ck_audit_logs_outcome",
        ),
        Index(
            "ix_audit_logs_target_created_at",
            "target_type",
            "target_id",
            text("created_at DESC"),
        ),
        Index(
            "ix_audit_logs_created_id",
            text("created_at DESC"),
            text("id DESC"),
        ),
    )
    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=new_uuid)
    actor_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL")
    )
    business_module: Mapped[str] = mapped_column(String(40), nullable=False)
    action: Mapped[str] = mapped_column(String(120), nullable=False)
    target_type: Mapped[str] = mapped_column(String(80), nullable=False)
    target_id: Mapped[str | None] = mapped_column(String(100))
    outcome: Mapped[str] = mapped_column(String(16), nullable=False)
    result_message: Mapped[str] = mapped_column(String(500), nullable=False)
    error_code: Mapped[str | None] = mapped_column(String(100))
    details: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False, default=dict)
    request_id: Mapped[str] = mapped_column(String(100), nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )


class AuthLoginAttempt(Base):
    """追加式登录安全事件与多 worker 共享滑窗限流记录。"""

    __tablename__ = "auth_login_attempts"
    __table_args__ = (
        CheckConstraint(
            "outcome IN ('SUCCESS', 'FAILED', 'RATE_LIMITED')",
            name="ck_auth_login_attempts_outcome",
        ),
        CheckConstraint(
            "(outcome = 'SUCCESS' AND failure_reason IS NULL) "
            "OR (outcome = 'FAILED' AND failure_reason IN "
            "('USER_NOT_FOUND', 'ACCOUNT_DISABLED', 'INVALID_PASSWORD')) "
            "OR (outcome = 'RATE_LIMITED' AND failure_reason IN "
            "('PAIR_RATE_LIMITED', 'IP_RATE_LIMITED', 'USER_RATE_LIMITED'))",
            name="ck_auth_login_attempts_reason",
        ),
        CheckConstraint(
            "length(btrim(client_ip)) BETWEEN 1 AND 64",
            name="ck_auth_login_attempts_client_ip",
        ),
        CheckConstraint(
            "length(btrim(username_normalized)) BETWEEN 1 AND 100",
            name="ck_auth_login_attempts_username",
        ),
        CheckConstraint(
            "length(btrim(request_id)) BETWEEN 1 AND 100",
            name="ck_auth_login_attempts_request_id",
        ),
        Index(
            "ix_auth_login_attempts_ip_user_time",
            "client_ip",
            "username_normalized",
            text("occurred_at DESC"),
        ),
        Index(
            "ix_auth_login_attempts_ip_time",
            "client_ip",
            text("occurred_at DESC"),
        ),
        Index(
            "ix_auth_login_attempts_user_time",
            "username_normalized",
            text("occurred_at DESC"),
        ),
    )
    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=new_uuid)
    occurred_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    client_ip: Mapped[str] = mapped_column(String(64), nullable=False)
    username_normalized: Mapped[str] = mapped_column(String(100), nullable=False)
    user_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL")
    )
    outcome: Mapped[str] = mapped_column(String(16), nullable=False)
    failure_reason: Mapped[str | None] = mapped_column(String(64))
    request_id: Mapped[str] = mapped_column(String(100), nullable=False)
