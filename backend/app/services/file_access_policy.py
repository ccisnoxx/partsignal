"""文件元数据与签名下载的细粒度角色、密级与业务对象归属授权策略。"""

from __future__ import annotations

import uuid
from typing import Any

from sqlalchemy import literal, select
from sqlalchemy.orm import Session

from app.errors import AppError
from app.models.articles import ArticlePublication, ProductMaterialAttachment
from app.models.configuration import PlatformProfile
from app.models.geo_answers import GeoAnswerSnapshot
from app.models.geo_files import FileRecord, GeoObservationAttachment
from app.models.geo_manual_collection import GeoManualDraft
from app.models.identity import User
from app.models.publication import PublicationAttachment
from app.schemas.common import AccountType
from app.services.file_records import FILE_REFERENCES, discover_file_record_foreign_keys

_VALID_ACCESS_LEVELS = frozenset({"PUBLIC", "INTERNAL", "RESTRICTED"})
_VIEWER_ACCESS_LEVELS = frozenset({"PUBLIC", "INTERNAL"})

# 与 test_rbac_viewer_fail_closed._VIEWER_READ_ALLOWLIST 对齐：VIEWER 有权只读的业务引用。
VIEWER_READABLE_FILE_REFERENCES: tuple[tuple[type[Any], Any], ...] = (
    (PlatformProfile, PlatformProfile.logo_file_id),
    (ProductMaterialAttachment, ProductMaterialAttachment.file_id),
    (ArticlePublication, ArticlePublication.screenshot_file_id),
    (GeoAnswerSnapshot, GeoAnswerSnapshot.raw_payload_file_id),
    (GeoAnswerSnapshot, GeoAnswerSnapshot.screenshot_file_id),
    (GeoObservationAttachment, GeoObservationAttachment.file_id),
)

# 仅 ADMIN / ENGINEER 有权访问的运营态与未提交草稿引用（VIEWER 默认 fail-closed 拒绝）。
OPERATOR_ONLY_FILE_REFERENCES: tuple[tuple[type[Any], Any], ...] = (
    (PublicationAttachment, PublicationAttachment.file_id),
    (GeoManualDraft, GeoManualDraft.raw_payload_file_id),
    (GeoManualDraft, GeoManualDraft.screenshot_file_id),
)


def _reference_columns(
    references: tuple[tuple[type[Any], Any], ...],
) -> frozenset[tuple[str, str]]:
    return frozenset((model.__tablename__, column.key) for model, column in references)


def assert_file_access_references_complete() -> None:
    """校验授权引用分类互不相交，且并集与 FILE_REFERENCES 及元数据外键严格一致。"""
    viewer_cols = _reference_columns(VIEWER_READABLE_FILE_REFERENCES)
    operator_cols = _reference_columns(OPERATOR_ONLY_FILE_REFERENCES)
    overlap = sorted(viewer_cols & operator_cols)
    if overlap:
        raise RuntimeError(f"文件授权引用分类存在重叠：{overlap}")
    classified = viewer_cols | operator_cols
    registered = _reference_columns(FILE_REFERENCES)
    discovered = discover_file_record_foreign_keys()
    if classified != registered or classified != discovered:
        raise RuntimeError(
            "文件授权引用分类与 FILE_REFERENCES / SQLAlchemy 外键不一致："
            f"missing_from_policy={sorted(discovered - classified)} "
            f"extra_in_policy={sorted(classified - discovered)}"
        )


def _referenced_in(
    db: Session,
    file_id: uuid.UUID,
    references: tuple[tuple[type[Any], Any], ...],
) -> bool:
    return any(
        db.scalar(select(literal(1)).where(column == file_id).limit(1)) is not None
        for _, column in references
    )


def can_actor_access_level(actor: User, access_level: str) -> bool:
    """按账号角色判定是否允许访问指定密级文件（默认 fail-closed）。"""
    if access_level not in _VALID_ACCESS_LEVELS:
        return False
    if actor.account_type in {AccountType.ADMIN.value, AccountType.ENGINEER.value}:
        return True
    if actor.account_type == AccountType.VIEWER.value:
        return access_level in _VIEWER_ACCESS_LEVELS
    return False


def authorize_file_read(db: Session, *, file: FileRecord, actor: User) -> None:
    """在元数据读取与下载签名前统一执行角色、密级与业务对象归属授权。"""
    if not can_actor_access_level(actor, file.access_level):
        raise AppError("PERMISSION_DENIED", "当前账号无权访问该密级文件", 403)

    if actor.account_type == AccountType.ADMIN.value:
        return

    if actor.account_type == AccountType.ENGINEER.value:
        if file.uploader_id == actor.id:
            return
        if file.status != "VERIFIED":
            raise AppError("PERMISSION_DENIED", "无权访问他人尚未完成校验的文件", 403)
        if _referenced_in(
            db, file.id, VIEWER_READABLE_FILE_REFERENCES + OPERATOR_ONLY_FILE_REFERENCES
        ):
            return
        raise AppError("PERMISSION_DENIED", "无权访问他人尚未关联业务的临时文件", 403)

    if actor.account_type == AccountType.VIEWER.value:
        if file.status != "VERIFIED":
            raise AppError("PERMISSION_DENIED", "只读账号仅可访问已校验的业务文件", 403)
        if _referenced_in(db, file.id, VIEWER_READABLE_FILE_REFERENCES):
            return
        raise AppError("PERMISSION_DENIED", "只读账号无权访问未关联业务或运营草稿文件", 403)

    raise AppError("PERMISSION_DENIED", "当前账号没有访问该文件的权限", 403)
