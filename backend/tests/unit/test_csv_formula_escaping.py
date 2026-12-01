"""验证用户与平台配置 CSV 导出均执行公式注入转义。"""

from __future__ import annotations

import csv
import io
import uuid
from datetime import UTC, datetime
from types import SimpleNamespace
from typing import cast
from unittest.mock import Mock

import pytest
from sqlalchemy.orm import Session

from app.models.identity import User
from app.services import platform_configuration
from app.services.csv_safety import safe_cell
from app.services.identity import export_users


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        ("=CMD|' /C calc'!A0", "'=CMD|' /C calc'!A0"),
        ("+SUM(A1:A2)", "'+SUM(A1:A2)"),
        ("-1+1", "'-1+1"),
        ("@SUM(1+1)", "'@SUM(1+1)"),
        ("  =1+1", "'  =1+1"),
        ("\t=1+1", "'\t=1+1"),
        ("\r+2", "'\r+2"),
        ("\n-3", "'\n-3"),
        ("normal-name", "normal-name"),
        ("", ""),
        (None, ""),
    ],
)
def test_safe_cell_escapes_formula_and_control_prefixes(raw: object, expected: str) -> None:
    assert safe_cell(raw) == expected


def test_export_users_escapes_formula_payloads(monkeypatch: pytest.MonkeyPatch) -> None:
    now = datetime(2026, 12, 1, 8, 0, tzinfo=UTC)
    actor = User(
        id=uuid.uuid4(),
        username="admin",
        display_name="管理员",
        account_type="ADMIN",
        is_active=True,
        must_change_password=False,
        revision=0,
        created_at=now,
    )
    risky_user = User(
        id=uuid.uuid4(),
        username="=cmd_user",
        display_name="\t+HYPERLINK(\"http://evil\")",
        account_type="ENGINEER",
        is_active=True,
        must_change_password=False,
        revision=0,
        created_at=now,
    )
    db = Mock(spec=Session)
    db.scalars.return_value = [risky_user]
    monkeypatch.setattr("app.services.identity.append_audit", lambda *_args, **_kwargs: None)

    csv_bytes = export_users(
        db=cast(Session, db),
        q=None,
        account_type=None,
        user_status=None,
        actor=actor,
        request_id="req-csv-users",
    )

    text = csv_bytes.decode("utf-8-sig")
    rows = list(csv.reader(io.StringIO(text)))
    assert len(rows) == 2
    assert rows[1][0] == "'=cmd_user"
    assert rows[1][1] == "'\t+HYPERLINK(\"http://evil\")"


def test_export_platform_profiles_escapes_formula_payloads(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    now = datetime(2026, 12, 1, 8, 0, tzinfo=UTC)
    db = Mock(spec=Session)
    db.scalars.return_value = [SimpleNamespace(id=uuid.uuid4())]
    projected_item = SimpleNamespace(
        name="@evil_platform",
        platform_type=SimpleNamespace(name="=TYPE()"),
        website_url="https://example.com",
        allowed_domains=["+evil.com", "safe.com"],
        is_active=True,
        platform_prompt=None,
        platform_account_count=2,
        updated_at=now,
    )
    monkeypatch.setattr(
        platform_configuration,
        "platform_profiles_out",
        lambda *_args, **_kwargs: [projected_item],
    )

    csv_text = platform_configuration.export_platform_profiles(
        db=cast(Session, db),
        q=None,
        platform_type_id=None,
        profile_status=None,
        configuration_status=None,
    )

    rows = list(csv.reader(io.StringIO(csv_text.lstrip("\ufeff"))))
    assert len(rows) == 2
    assert rows[1][0] == "'@evil_platform"
    assert rows[1][1] == "'=TYPE()"
    assert rows[1][3] == "'+evil.com;safe.com"
