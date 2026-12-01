"""登录速率限制、指数退避与持久化安全审计。"""

from __future__ import annotations

import ipaddress
import logging
import math
import uuid
from datetime import UTC, datetime, timedelta
from typing import Literal

from fastapi import Request
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.errors import AppError
from app.models.identity import AuthLoginAttempt

security_logger = logging.getLogger("partsignal.security")

LOGIN_WINDOW_SECONDS = 900
LOGIN_PAIR_MAX_FAILURES = 5
LOGIN_IP_MAX_FAILURES = 20
LOGIN_USER_MAX_FAILURES = 15
LOGIN_MAX_COOLDOWN_SECONDS = 900

LoginFailureReason = Literal["USER_NOT_FOUND", "ACCOUNT_DISABLED", "INVALID_PASSWORD"]
LoginRateLimitReason = Literal["PAIR_RATE_LIMITED", "IP_RATE_LIMITED", "USER_RATE_LIMITED"]


def normalize_login_username(username: str) -> str:
    """规范化登录用户名；空白输入归并为占位符，防止安全审计落库违反约束。"""
    normalized = username.strip().lower()[:100]
    return normalized or "<blank>"


def _parse_ip(raw: str | None) -> str | None:
    if not raw:
        return None
    candidate = raw.strip()
    if not candidate or len(candidate) > 64:
        return None
    try:
        return str(ipaddress.ip_address(candidate))
    except ValueError:
        return None


def extract_client_ip(request: Request, *, trust_proxy_headers: bool = False) -> str:
    """提取客户端 IP；默认仅信任直连对端地址，避免未受信代理伪造头绕过限流。"""
    if trust_proxy_headers:
        real_ip = _parse_ip(request.headers.get("x-real-ip"))
        if real_ip is not None:
            return real_ip
        forwarded = request.headers.get("x-forwarded-for", "")
        if forwarded:
            first = _parse_ip(forwarded.split(",", 1)[0])
            if first is not None:
                return first
    host = request.client.host if request.client is not None else None
    parsed = _parse_ip(host)
    if parsed is not None:
        return parsed
    cleaned = (host or "").strip()[:64]
    return cleaned or "unknown"


def _utc(value: datetime) -> datetime:
    return value.astimezone(UTC) if value.tzinfo is not None else value.replace(tzinfo=UTC)


def _db_now(db: Session) -> datetime:
    value = db.scalar(select(func.now()))
    return _utc(value) if isinstance(value, datetime) else datetime.now(UTC)


def _window_failure_stats(
    db: Session,
    *,
    since: datetime,
    client_ip: str | None = None,
    username_normalized: str | None = None,
    reset_on_success: bool = False,
) -> tuple[int, datetime | None]:
    effective_since = since
    if reset_on_success:
        success_query = select(func.max(AuthLoginAttempt.occurred_at)).where(
            AuthLoginAttempt.outcome == "SUCCESS",
            AuthLoginAttempt.occurred_at >= since,
        )
        if client_ip is not None:
            success_query = success_query.where(AuthLoginAttempt.client_ip == client_ip)
        if username_normalized is not None:
            success_query = success_query.where(
                AuthLoginAttempt.username_normalized == username_normalized
            )
        last_success = db.scalar(success_query)
        if isinstance(last_success, datetime):
            effective_since = max(effective_since, _utc(last_success))

    fail_query = select(
        func.count(AuthLoginAttempt.id),
        func.max(AuthLoginAttempt.occurred_at),
    ).where(
        AuthLoginAttempt.outcome == "FAILED",
        AuthLoginAttempt.occurred_at > effective_since,
    )
    if client_ip is not None:
        fail_query = fail_query.where(AuthLoginAttempt.client_ip == client_ip)
    if username_normalized is not None:
        fail_query = fail_query.where(
            AuthLoginAttempt.username_normalized == username_normalized
        )
    count, last_failed = db.execute(fail_query).one()
    return int(count or 0), (_utc(last_failed) if isinstance(last_failed, datetime) else None)


def _remaining_cooldown(
    *,
    now: datetime,
    last_failed: datetime | None,
    cooldown_seconds: int,
) -> int:
    if last_failed is None:
        return 0
    unlock_at = last_failed + timedelta(seconds=cooldown_seconds)
    remaining = (unlock_at - now).total_seconds()
    return max(0, math.ceil(remaining)) if remaining > 0 else 0


def check_login_rate_limit(
    db: Session,
    *,
    client_ip: str,
    username_normalized: str,
    request_id: str,
) -> None:
    """在执行 Argon2 校验前评估 IP/账号滑窗退避，超限时记录安全事件并拒绝。"""
    now = _db_now(db)
    window_start = now - timedelta(seconds=LOGIN_WINDOW_SECONDS)
    best_retry_after = 0
    best_reason: LoginRateLimitReason | None = None

    pair_count, pair_last = _window_failure_stats(
        db,
        since=window_start,
        client_ip=client_ip,
        username_normalized=username_normalized,
        reset_on_success=True,
    )
    if pair_count >= LOGIN_PAIR_MAX_FAILURES:
        cooldown = min(
            LOGIN_MAX_COOLDOWN_SECONDS,
            30 * (2 ** min(pair_count - LOGIN_PAIR_MAX_FAILURES, 5)),
        )
        remaining = _remaining_cooldown(now=now, last_failed=pair_last, cooldown_seconds=cooldown)
        if remaining > best_retry_after:
            best_retry_after = remaining
            best_reason = "PAIR_RATE_LIMITED"

    ip_count, ip_last = _window_failure_stats(
        db,
        since=window_start,
        client_ip=client_ip,
        reset_on_success=False,
    )
    if ip_count >= LOGIN_IP_MAX_FAILURES:
        cooldown = min(
            LOGIN_MAX_COOLDOWN_SECONDS,
            60 * (2 ** min((ip_count - LOGIN_IP_MAX_FAILURES) // 5, 4)),
        )
        remaining = _remaining_cooldown(now=now, last_failed=ip_last, cooldown_seconds=cooldown)
        if remaining > best_retry_after:
            best_retry_after = remaining
            best_reason = "IP_RATE_LIMITED"

    user_count, user_last = _window_failure_stats(
        db,
        since=window_start,
        username_normalized=username_normalized,
        reset_on_success=True,
    )
    if user_count >= LOGIN_USER_MAX_FAILURES:
        cooldown = min(
            LOGIN_MAX_COOLDOWN_SECONDS,
            60 * (2 ** min((user_count - LOGIN_USER_MAX_FAILURES) // 5, 4)),
        )
        remaining = _remaining_cooldown(now=now, last_failed=user_last, cooldown_seconds=cooldown)
        if remaining > best_retry_after:
            best_retry_after = remaining
            best_reason = "USER_RATE_LIMITED"

    if best_retry_after > 0 and best_reason is not None:
        db.add(
            AuthLoginAttempt(
                client_ip=client_ip[:64] or "unknown",
                username_normalized=username_normalized,
                user_id=None,
                outcome="RATE_LIMITED",
                failure_reason=best_reason,
                request_id=request_id[:100] or "unknown",
                occurred_at=now,
            )
        )
        db.commit()
        security_logger.warning(
            "auth.login_rate_limited request_id=%s client_ip=%s username=%s "
            "reason=%s retry_after=%s",
            request_id,
            client_ip,
            username_normalized,
            best_reason,
            best_retry_after,
        )
        raise AppError(
            "RATE_LIMITED",
            "登录尝试过于频繁，请稍后再试",
            429,
            details={"retry_after_seconds": best_retry_after},
            headers={"Retry-After": str(best_retry_after)},
        )


def record_login_failure(
    db: Session,
    *,
    client_ip: str,
    username_normalized: str,
    user_id: uuid.UUID | None,
    reason: LoginFailureReason,
    request_id: str,
) -> None:
    """持久化登录失败安全事件并输出不含密码的结构化安全日志。"""
    db.add(
        AuthLoginAttempt(
            client_ip=client_ip[:64] or "unknown",
            username_normalized=username_normalized,
            user_id=user_id,
            outcome="FAILED",
            failure_reason=reason,
            request_id=request_id[:100] or "unknown",
        )
    )
    db.commit()
    security_logger.warning(
        "auth.login_failed request_id=%s client_ip=%s username=%s reason=%s",
        request_id,
        client_ip,
        username_normalized,
        reason,
    )


def append_login_success(
    db: Session,
    *,
    client_ip: str,
    username_normalized: str,
    user_id: uuid.UUID,
    request_id: str,
) -> None:
    """在会话创建同一事务内记录登录成功，重置该账号/IP 连续失败计数。"""
    db.add(
        AuthLoginAttempt(
            client_ip=client_ip[:64] or "unknown",
            username_normalized=username_normalized,
            user_id=user_id,
            outcome="SUCCESS",
            failure_reason=None,
            request_id=request_id[:100] or "unknown",
        )
    )
