"""密码、会话令牌和 CSRF 令牌的安全原语。"""

from __future__ import annotations

import hashlib
import hmac
import secrets
import uuid

from argon2 import PasswordHasher
from argon2.exceptions import VerificationError

from app.config import settings

password_hasher = PasswordHasher()
_DUMMY_PASSWORD_HASH: str | None = None


def hash_password(password: str) -> str:
    """使用 Argon2id 保存内部账号密码。"""
    return password_hasher.hash(password)


def verify_password(password_hash: str, password: str) -> bool:
    """校验密码，任何格式或密码错误均返回失败。"""
    try:
        return password_hasher.verify(password_hash, password)
    except VerificationError:
        return False


def verify_dummy_password(password: str) -> None:
    """对不存在或停用账号执行同等 Argon2id 校验，消除时序账号枚举信号。"""
    global _DUMMY_PASSWORD_HASH
    if _DUMMY_PASSWORD_HASH is None:
        _DUMMY_PASSWORD_HASH = password_hasher.hash("partsignal-dummy-timing-guard-secret")
    verify_password(_DUMMY_PASSWORD_HASH, password)


def generate_token() -> str:
    """生成具有足够熵的浏览器会话或 CSRF 明文令牌。"""
    return secrets.token_urlsafe(48)


def hash_token(token: str) -> str:
    """使用部署密钥生成令牌摘要，数据库不保存可直接使用的明文。"""
    return hmac.new(
        settings.session_secret.encode("utf-8"), token.encode("utf-8"), hashlib.sha256
    ).hexdigest()


def public_session_binding(session_id: uuid.UUID) -> str:
    """单向推导可公开的会话绑定，不暴露内部 ID 或任何可重放凭据。"""
    message = f"partsignal-session-binding-v1:{session_id}".encode()
    return hmac.new(
        settings.session_secret.encode("utf-8"), message, hashlib.sha256
    ).hexdigest()
