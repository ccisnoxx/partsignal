"""文件 access_level 授权策略与外键归类完备性单元测试。"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta
from typing import cast
from unittest.mock import Mock

import pytest
from sqlalchemy.orm import Session

from app.errors import AppError
from app.models.geo_files import FileRecord
from app.models.identity import User
from app.services.file_access_policy import (
    assert_file_access_references_complete,
    authorize_file_read,
    can_actor_access_level,
)


def _user(account_type: str, user_id: uuid.UUID | None = None) -> User:
    return User(
        id=user_id or uuid.uuid4(),
        username=f"user-{account_type.lower()}",
        display_name=account_type,
        password_hash="not-used",
        account_type=account_type,
        is_active=True,
        must_change_password=False,
    )


def _file(
    *,
    uploader_id: uuid.UUID,
    access_level: str = "INTERNAL",
    status: str = "VERIFIED",
) -> FileRecord:
    now = datetime.now(UTC)
    return FileRecord(
        id=uuid.uuid4(),
        category="EVIDENCE",
        original_filename="evidence.txt",
        object_key=f"test/evidence/{uuid.uuid4()}.txt",
        content_type="text/plain",
        size=10,
        sha256="a" * 64,
        access_level=access_level,
        status=status,
        uploader_id=uploader_id,
        upload_expires_at=now + timedelta(minutes=10),
        created_at=now,
        verified_at=now if status == "VERIFIED" else None,
    )


def test_file_access_reference_classification_covers_all_foreign_keys() -> None:
    """所有指向 file_records.id 的外键必须显式归类为 VIEWER 可读或运营专属。"""
    assert_file_access_references_complete()


@pytest.mark.parametrize(
    ("role", "level", "expected"),
    [
        ("ADMIN", "PUBLIC", True),
        ("ADMIN", "INTERNAL", True),
        ("ADMIN", "RESTRICTED", True),
        ("ENGINEER", "PUBLIC", True),
        ("ENGINEER", "INTERNAL", True),
        ("ENGINEER", "RESTRICTED", True),
        ("VIEWER", "PUBLIC", True),
        ("VIEWER", "INTERNAL", True),
        ("VIEWER", "RESTRICTED", False),
        ("VIEWER", "UNKNOWN", False),
        ("UNKNOWN_ROLE", "PUBLIC", False),
    ],
)
def test_can_actor_access_level_matrix(role: str, level: str, expected: bool) -> None:
    assert can_actor_access_level(_user(role), level) is expected


def test_authorize_file_read_enforces_owner_status_and_unlinked_boundaries() -> None:
    uploader_id = uuid.uuid4()
    uploader = _user("ENGINEER", uploader_id)
    other_engineer = _user("ENGINEER")
    admin = _user("ADMIN")
    viewer = _user("VIEWER")

    unlinked_db = Mock(spec=Session)
    unlinked_db.scalar.return_value = None

    pending_file = _file(uploader_id=uploader_id, access_level="INTERNAL", status="PENDING")
    # 上传者本人与管理员可读未完成校验文件；其他工程师和 VIEWER 拒绝
    authorize_file_read(cast(Session, unlinked_db), file=pending_file, actor=uploader)
    authorize_file_read(cast(Session, unlinked_db), file=pending_file, actor=admin)
    for blocked in (other_engineer, viewer):
        with pytest.raises(AppError) as err:
            authorize_file_read(cast(Session, unlinked_db), file=pending_file, actor=blocked)
        assert err.value.status_code == 403
        assert err.value.code == "PERMISSION_DENIED"

    # 未关联任何业务对象的孤立 VERIFIED 文件：仅上传者与 ADMIN 可读
    unlinked_verified = _file(uploader_id=uploader_id, access_level="PUBLIC", status="VERIFIED")
    authorize_file_read(cast(Session, unlinked_db), file=unlinked_verified, actor=uploader)
    authorize_file_read(cast(Session, unlinked_db), file=unlinked_verified, actor=admin)
    for blocked in (other_engineer, viewer):
        with pytest.raises(AppError) as err:
            authorize_file_read(cast(Session, unlinked_db), file=unlinked_verified, actor=blocked)
        assert err.value.status_code == 403

    # VIEWER 访问 RESTRICTED 直接 fail-closed 403，无需查引用表
    restricted = _file(uploader_id=uploader_id, access_level="RESTRICTED", status="VERIFIED")
    never_query_db = Mock(spec=Session)
    never_query_db.scalar.side_effect = AssertionError("VIEWER 访问 RESTRICTED 不得继续查询引用表")
    with pytest.raises(AppError) as err:
        authorize_file_read(cast(Session, never_query_db), file=restricted, actor=viewer)
    assert err.value.status_code == 403
