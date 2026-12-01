"""验证严格 CORS Origin 解析与登录安全边界单元测试。"""

from __future__ import annotations

from types import SimpleNamespace
from typing import cast

import pytest
from fastapi import Request
from pydantic import ValidationError

from app.config import Settings, parse_allowed_origins
from app.schemas.common import (
    PASSWORD_MAX_LENGTH,
    ChangePasswordRequest,
    LoginRequest,
    ResetPasswordRequest,
    UserCreate,
)
from app.security import verify_dummy_password
from app.services.auth_login_protection import extract_client_ip, normalize_login_username
from tests.unit.test_geo_configuration import production_configuration


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        ("https://geo.962850.xyz", ["https://geo.962850.xyz"]),
        (
            "https://Geo.Example.COM, https://admin.example.com:8443",
            ["https://geo.example.com", "https://admin.example.com:8443"],
        ),
    ],
)
def test_production_cors_accepts_strict_https_origins(raw: str, expected: list[str]) -> None:
    configured = Settings(
        _env_file=None,
        **{**production_configuration(), "CORS_ALLOWED_ORIGINS": raw},
    )
    assert configured.parsed_allowed_origins == expected


@pytest.mark.parametrize(
    ("raw", "pattern"),
    [
        ("", "至少一个合法的 HTTPS"),
        ("   ", "至少一个合法的 HTTPS"),
        ("*", "通配符"),
        ("https://*.example.com", "通配符"),
        ("null", "null 来源"),
        ("http://geo.962850.xyz", "必须使用 HTTPS"),
        ("https://localhost:5173", "本地或回环地址"),
        ("https://127.0.0.1:8443", "本地或回环地址"),
        ("https://[::1]:8443", "本地或回环地址"),
        ("https://geo.962850.xyz/", "尾部斜杠"),
        ("https://geo.962850.xyz/app", "路径"),
        ("https://geo.962850.xyz?a=1", "查询串"),
        ("https://user:pass@geo.962850.xyz", "用户信息"),
        ("https://geo.962850.xyz,https://GEO.962850.XYZ", "重复来源"),
        ("https://geo.962850.xyz,", "空项"),
        ("not-a-url", "合法的 scheme://host"),
    ],
)
def test_production_cors_rejects_unsafe_or_malformed_origins(raw: str, pattern: str) -> None:
    with pytest.raises(ValidationError, match=pattern):
        Settings(
            _env_file=None,
            **{**production_configuration(), "CORS_ALLOWED_ORIGINS": raw},
        )


def test_development_cors_allows_localhost_http_but_still_rejects_wildcard() -> None:
    parsed = parse_allowed_origins(
        "http://localhost:5173, http://127.0.0.1:4174", production=False
    )
    assert parsed == [
        "http://localhost:5173",
        "http://127.0.0.1:4174",
    ]
    with pytest.raises(ValueError, match="通配符"):
        parse_allowed_origins("*", production=False)
    with pytest.raises(ValueError, match="重复来源"):
        parse_allowed_origins("http://localhost:5173,http://LOCALHOST:5173", production=False)


def test_password_schemas_enforce_max_length_to_prevent_argon2_dos() -> None:
    too_long = "A" * (PASSWORD_MAX_LENGTH + 1)
    with pytest.raises(ValidationError):
        LoginRequest(username="ops", password=too_long)
    with pytest.raises(ValidationError):
        UserCreate(
            username="ops_user",
            display_name="Ops",
            temporary_password=too_long,
            account_type="ENGINEER",
        )
    with pytest.raises(ValidationError):
        ResetPasswordRequest(temporary_password=too_long, expected_revision=0)
    with pytest.raises(ValidationError):
        ChangePasswordRequest(old_password=too_long, new_password="ValidPassword123!")
    with pytest.raises(ValidationError):
        ChangePasswordRequest(old_password="ValidPassword123!", new_password=too_long)


def test_extract_client_ip_ignores_proxy_headers_unless_explicitly_trusted() -> None:
    request = cast(
        Request,
        SimpleNamespace(
            client=SimpleNamespace(host="198.51.100.10"),
            headers={"x-forwarded-for": "203.0.113.5, 10.0.0.1", "x-real-ip": "203.0.113.9"},
        ),
    )
    assert extract_client_ip(request, trust_proxy_headers=False) == "198.51.100.10"
    assert extract_client_ip(request, trust_proxy_headers=True) == "203.0.113.9"

    spoofed = cast(
        Request,
        SimpleNamespace(
            client=SimpleNamespace(host="198.51.100.10"),
            headers={"x-real-ip": "not-an-ip", "x-forwarded-for": "203.0.113.7, 10.0.0.1"},
        ),
    )
    assert extract_client_ip(spoofed, trust_proxy_headers=True) == "203.0.113.7"
    assert normalize_login_username("   ") == "<blank>"
    # 确保哑 Argon2 校验可执行且不抛异常
    verify_dummy_password("wrong-password-12345")
