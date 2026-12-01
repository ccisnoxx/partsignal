"""账号、密码与 PostgreSQL 会话的事务命令。"""

from __future__ import annotations

import csv
import io
import uuid
from datetime import UTC, datetime, timedelta
from typing import Literal

from sqlalchemy import func, or_, select, text, union_all
from sqlalchemy import update as sa_update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session
from sqlalchemy.sql import Select
from sqlalchemy.sql.elements import ColumnElement

from app.audit import append_audit
from app.audit_types import AuditEntry, AuditModule, AuditOutcome
from app.config import settings
from app.errors import AppError, in_use, not_found
from app.models.ai_generation import AIChannel, AIModel, GenerationJob
from app.models.article_ai_jobs import ArticleAiDraftJob
from app.models.articles import (
    Article,
    ArticleAiGenerationSnapshot,
    ArticlePublication,
    ArticlePublicationEvent,
    ArticleRevision,
    ProductMaterialAttachment,
)
from app.models.campaign import ContentCampaign
from app.models.configuration import (
    ContentHumanizationPrompt,
    PlatformPrompt,
    PlatformPromptVersion,
    PlatformType,
)
from app.models.content import (
    ContentBriefSnapshot,
    ContentReviewRecord,
    ContentTask,
    ContentTaskBatchRequest,
    ContentVersion,
)
from app.models.content_quality import ContentQualityCheckJob
from app.models.cost_accounting import OperatingCostEntry
from app.models.geo_analysis import GeoRunReview
from app.models.geo_browser_sessions import GeoBrowserSession
from app.models.geo_catalog import GeoSubject
from app.models.geo_citation_links import GeoCitationPublicationLink
from app.models.geo_files import FileRecord, GeoObservation
from app.models.geo_interventions import GeoIntervention
from app.models.geo_manual_cancellation import GeoManualRunCancellation
from app.models.geo_manual_collection import GeoManualDraft, GeoManualSubmission
from app.models.geo_monitoring_plans import GeoMonitoringPlan
from app.models.geo_opportunities import (
    GeoOpportunity,
    GeoOpportunityAction,
    GeoOpportunityEvaluation,
)
from app.models.geo_opportunity_decisions import GeoOpportunityDecision
from app.models.geo_opportunity_evaluation import GeoOpportunityEvaluationRun
from app.models.geo_opportunity_schedule import GeoOpportunitySchedule
from app.models.geo_prompt_variants import GeoPromptVariant
from app.models.geo_report_snapshots import GeoReportSnapshot
from app.models.geo_retests import GeoRetestBaseline, GeoRetestRequest
from app.models.geo_rules import GeoRuleSetRevision
from app.models.geo_runs import GeoObservationBatch, GeoObservationRun
from app.models.geo_surfaces import GeoCollectionProfile, GeoEngineSurface
from app.models.identity import (
    SessionRecord,
    User,
)
from app.models.product_facts import FactReviewRecord, FactVersion, Product
from app.models.publication import (
    PublicationVerification,
    PublicationWork,
    PublicationWorkEvent,
    PublishedArticleHealthCheck,
    PublishedContentIssue,
)
from app.schemas.common import (
    ChangePasswordRequest,
    LoginRequest,
    ResetPasswordRequest,
    UserBulkStatusFailure,
    UserBulkStatusFailureCode,
    UserBulkStatusRequest,
    UserCreate,
    UserList,
    UserOut,
    UserStatus,
    UserSummary,
    UserUpdate,
)
from app.security import (
    generate_token,
    hash_password,
    hash_token,
    verify_dummy_password,
    verify_password,
)
from app.services.auth_login_protection import (
    append_login_success,
    check_login_rate_limit,
    normalize_login_username,
    record_login_failure,
)
from app.services.csv_safety import safe_cell
from app.services.current_actor import discard_auth_heartbeat

_USER_STATE_LOCK = text("LOCK TABLE users IN SHARE ROW EXCLUSIVE MODE")
_BULK_ITEM_ERROR_CODES: set[UserBulkStatusFailureCode] = {
    "NOT_FOUND",
    "REVISION_CONFLICT",
    "LAST_ADMIN_REQUIRED",
    "INVALID_STATE_TRANSITION",
}
UserResourceAction = Literal["UPDATE", "RESET_PASSWORD", "ENABLE", "DISABLE", "DELETE"]
UserWorkflowStage = Literal["FIRST_PASSWORD_CHANGE", "ACTIVE", "DISABLED"]
UserPrimaryTask = Literal["MANAGE_LOGIN_SECURITY", "MANAGE_USER", "ENABLE_USER"]


def user_stage(user: User) -> tuple[UserWorkflowStage, UserPrimaryTask]:
    """从账号权威状态投影当前阶段与唯一主任务。"""
    if not user.is_active:
        return "DISABLED", "ENABLE_USER"
    if user.must_change_password:
        return "FIRST_PASSWORD_CHANGE", "MANAGE_LOGIN_SECURITY"
    return "ACTIVE", "MANAGE_USER"


def _user_business_reference_counts(
    db: Session, user_ids: list[uuid.UUID]
) -> dict[uuid.UUID, int]:
    """一次查询统计用户承担的全部不可删除业务历史引用。"""
    if not user_ids:
        return {}
    columns = (
        AIChannel.created_by,
        AIModel.created_by,
        GenerationJob.created_by,
        PlatformType.created_by,
        PlatformPrompt.updated_by,
        PlatformPromptVersion.created_by,
        PlatformPromptVersion.published_by,
        ContentHumanizationPrompt.updated_by,
        ContentCampaign.owner_id,
        ContentCampaign.created_by,
        ContentCampaign.updated_by,
        ContentTask.created_by,
        ContentTask.assignee_id,
        ContentTask.assigned_by,
        ContentBriefSnapshot.created_by,
        ContentTaskBatchRequest.created_by,
        ContentVersion.created_by,
        ContentReviewRecord.actor_id,
        ContentQualityCheckJob.created_by,
        GeoObservation.tested_by,
        GeoSubject.created_by,
        GeoPromptVariant.created_by,
        GeoEngineSurface.created_by,
        GeoCollectionProfile.created_by,
        GeoBrowserSession.created_by,
        GeoBrowserSession.revoked_by,
        GeoMonitoringPlan.created_by,
        GeoMonitoringPlan.updated_by,
        GeoObservationBatch.created_by,
        GeoManualDraft.updated_by,
        GeoManualSubmission.submitted_by,
        GeoManualRunCancellation.cancelled_by,
        GeoRunReview.reviewer_id,
        GeoRuleSetRevision.created_by,
        GeoOpportunity.acknowledged_by,
        GeoOpportunity.resolved_by,
        GeoOpportunity.assignee_id,
        GeoOpportunity.assigned_by,
        GeoOpportunityAction.created_by,
        GeoOpportunityEvaluation.created_by,
        GeoOpportunityEvaluationRun.created_by,
        GeoOpportunitySchedule.authorizer_id,
        GeoRetestBaseline.created_by,
        GeoRetestRequest.created_by,
        GeoOpportunityDecision.created_by,
        GeoIntervention.assignee_id,
        GeoIntervention.created_by,
        GeoIntervention.updated_by,
        GeoMonitoringPlan.default_assignee_id,
        GeoObservationRun.assignee_id,
        GeoCitationPublicationLink.confirmed_by,
        GeoReportSnapshot.created_by,
        OperatingCostEntry.created_by,
        OperatingCostEntry.voided_by,
        FileRecord.uploader_id,
        Product.last_reviewed_by,
        Product.facts_updated_by,
        ProductMaterialAttachment.created_by,
        Article.owner_id,
        Article.created_by,
        Article.updated_by,
        ArticleRevision.created_by,
        ArticlePublication.registered_by,
        ArticlePublication.verified_by,
        ArticlePublicationEvent.actor_id,
        ArticleAiGenerationSnapshot.created_by,
        ArticleAiDraftJob.actor_id,
        FactVersion.created_by,
        FactVersion.approved_by,
        FactVersion.assignee_id,
        FactVersion.assigned_by,
        FactReviewRecord.actor_id,
        PublicationWork.created_by,
        PublicationWork.closed_by,
        PublicationWork.assignee_id,
        PublicationWork.assigned_by,
        PublicationWorkEvent.actor_id,
        PublicationVerification.actor_id,
        PublishedContentIssue.opened_by,
        PublishedContentIssue.resolved_by,
        PublishedContentIssue.assignee_id,
        PublishedContentIssue.assigned_by,
        PublishedArticleHealthCheck.triggered_by,
    )
    references = union_all(
        *(select(column.label("user_id")).where(column.in_(user_ids)) for column in columns)
    ).subquery()
    return {
        user_id: int(count)
        for user_id, count in db.execute(
            select(references.c.user_id, func.count())
            .group_by(references.c.user_id)
        ).tuples()
    }


def _user_actions(
    user: User,
    *,
    actor: User,
    active_admin_total: int,
    has_business_reference: bool,
) -> list[UserResourceAction]:
    """按当前操作者、账号状态和历史归属投影用户命令。"""
    actions: list[UserResourceAction] = ["UPDATE"]
    if user.id != actor.id:
        actions.append("RESET_PASSWORD")
    if user.is_active:
        if not (
            user.account_type == "ADMIN"
            and active_admin_total <= 1
        ):
            actions.append("DISABLE")
    else:
        actions.append("ENABLE")
        if not has_business_reference:
            actions.append("DELETE")
    return actions


def users_out(db: Session, users: list[User], *, actor: User) -> list[UserOut]:
    """批量投影用户动作，避免按行查询管理员数量或历史引用。"""
    if not users:
        return []
    active_admin_total = int(
        db.scalar(
            select(func.count())
            .select_from(User)
            .where(User.account_type == "ADMIN", User.is_active.is_(True))
        )
        or 0
    )
    reference_counts = _user_business_reference_counts(db, [user.id for user in users])
    output: list[UserOut] = []
    for user in users:
        workflow_stage, primary_task = user_stage(user)
        output.append(UserOut.model_validate(
            {
                **{
                    field: getattr(user, field)
                    for field in UserOut.model_fields
                    if field
                    not in {"available_actions", "deletion", "workflow_stage", "primary_task"}
                },
                "workflow_stage": workflow_stage,
                "primary_task": primary_task,
                "deletion": (
                    {
                        "blockers": (
                            [
                                {
                                    "type": "USER_BUSINESS_HISTORY",
                                    "count": reference_counts[user.id],
                                }
                            ]
                            if user.id in reference_counts
                            else []
                        )
                    }
                    if not user.is_active and user.id != actor.id
                    else None
                ),
                "available_actions": _user_actions(
                    user,
                    actor=actor,
                    active_admin_total=active_admin_total,
                    has_business_reference=user.id in reference_counts,
                ),
            }
        ))
    return output


def user_out(db: Session, user: User, *, actor: User) -> UserOut:
    """投影单个管理用户及其当前动作。"""
    return users_out(db, [user], actor=actor)[0]


def _user_search_conditions(q: str | None) -> list[ColumnElement[bool]]:
    """把 SQL 通配符按普通字符匹配用户名或显示名称。"""
    if q is None or not (term := q.strip()):
        return []
    escaped = term.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
    pattern = f"%{escaped}%"
    return [
        or_(
            User.username.ilike(pattern, escape="\\"),
            User.display_name.ilike(pattern, escape="\\"),
        )
    ]


def _filtered_users_query(
    *,
    q: str | None,
    account_type: str | None,
    user_status: UserStatus | None,
) -> Select[tuple[User]]:
    """构造列表与 CSV 共用的用户筛选和稳定排序。"""
    conditions = _user_search_conditions(q)
    if account_type is not None:
        conditions.append(User.account_type == account_type)
    if user_status is not None:
        conditions.append(User.is_active.is_(user_status == UserStatus.ENABLED))
    return select(User).where(*conditions).order_by(User.created_at, User.id)


def _user_summary(db: Session) -> UserSummary:
    """实时统计全部用户，结果不受列表筛选影响。"""
    totals = db.execute(
        select(
            func.count(User.id),
            func.count(User.id).filter(User.is_active.is_(True)),
            func.count(User.id).filter(User.is_active.is_(False)),
            func.count(User.id).filter(User.must_change_password.is_(True)),
            func.count(User.id).filter(User.account_type == "ADMIN"),
            func.count(User.id).filter(User.account_type == "VIEWER"),
        )
    ).one()
    return UserSummary(
        user_total=int(totals[0]),
        enabled_total=int(totals[1]),
        disabled_total=int(totals[2]),
        must_change_password_total=int(totals[3]),
        admin_total=int(totals[4]),
        viewer_total=int(totals[5]),
    )


def list_users(
    *,
    db: Session,
    q: str | None,
    account_type: str | None,
    user_status: UserStatus | None,
    page: int,
    page_size: int,
    actor: User,
) -> UserList:
    """返回当前筛选的稳定分页窗口和未筛选全局摘要。"""
    query = _filtered_users_query(
        q=q,
        account_type=account_type,
        user_status=user_status,
    )
    total = int(db.scalar(select(func.count()).select_from(query.order_by(None).subquery())) or 0)
    users = list(db.scalars(query.offset((page - 1) * page_size).limit(page_size)))
    return UserList(
        items=users_out(db, users, actor=actor),
        page=page,
        page_size=page_size,
        total=total,
        summary=_user_summary(db),
    )


def export_users(
    *,
    db: Session,
    q: str | None,
    account_type: str | None,
    user_status: UserStatus | None,
    actor: User,
    request_id: str,
) -> bytes:
    """生成批准字段的 UTF-8 BOM CSV，并在成功生成后提交导出审计。"""
    users = list(
        db.scalars(
            _filtered_users_query(
                q=q,
                account_type=account_type,
                user_status=user_status,
            )
        )
    )
    output = io.StringIO(newline="")
    output.write("\ufeff")
    writer = csv.writer(output)
    writer.writerow(
        [
            safe_cell(column)
            for column in ("用户名", "显示名称", "账号类型", "状态", "必须修改密码", "创建时间")
        ]
    )
    for user in users:
        writer.writerow(
            [
                safe_cell(user.username),
                safe_cell(user.display_name),
                safe_cell(user.account_type),
                safe_cell("ENABLED" if user.is_active else "DISABLED"),
                safe_cell("YES" if user.must_change_password else "NO"),
                safe_cell(user.created_at),
            ]
        )
    csv_bytes = output.getvalue().encode("utf-8")
    append_audit(
        db,
        AuditEntry(
            actor_id=actor.id,
            business_module=AuditModule.IDENTITY,
            action="user.exported",
            target_type="UserExport",
            target_id=actor.id,
            request_id=request_id,
            outcome=AuditOutcome.SUCCESS,
            result_message="用户列表导出完成",
            details={
                "facts": {
                    "account_type": account_type,
                    "status": user_status.value if user_status is not None else None,
                    "row_count": len(users),
                }
            },
        ),
    )
    db.commit()
    return csv_bytes


def login(
    db: Session,
    payload: LoginRequest,
    *,
    client_ip: str = "unknown",
    request_id: str = "unknown",
) -> tuple[User, SessionRecord, str, str]:
    """校验内部账号并创建可撤销的 PostgreSQL 会话，防爆破、防枚举并记录失败安全事件。"""
    username_normalized = normalize_login_username(payload.username)
    check_login_rate_limit(
        db,
        client_ip=client_ip,
        username_normalized=username_normalized,
        request_id=request_id,
    )
    user = db.scalar(select(User).where(User.username == username_normalized))
    if user is None:
        verify_dummy_password(payload.password)
        record_login_failure(
            db,
            client_ip=client_ip,
            username_normalized=username_normalized,
            user_id=None,
            reason="USER_NOT_FOUND",
            request_id=request_id,
        )
        raise AppError("AUTH_REQUIRED", "用户名或密码错误", 401)
    if not user.is_active:
        verify_dummy_password(payload.password)
        record_login_failure(
            db,
            client_ip=client_ip,
            username_normalized=username_normalized,
            user_id=user.id,
            reason="ACCOUNT_DISABLED",
            request_id=request_id,
        )
        raise AppError("AUTH_REQUIRED", "用户名或密码错误", 401)
    if not verify_password(user.password_hash, payload.password):
        record_login_failure(
            db,
            client_ip=client_ip,
            username_normalized=username_normalized,
            user_id=user.id,
            reason="INVALID_PASSWORD",
            request_id=request_id,
        )
        raise AppError("AUTH_REQUIRED", "用户名或密码错误", 401)
    session_token = generate_token()
    csrf_token = generate_token()
    session = SessionRecord(
        token_hash=hash_token(session_token),
        csrf_hash=hash_token(csrf_token),
        user=user,
        expires_at=datetime.now(UTC) + timedelta(seconds=settings.session_ttl_seconds),
    )
    db.add(session)
    append_login_success(
        db,
        client_ip=client_ip,
        username_normalized=username_normalized,
        user_id=user.id,
        request_id=request_id,
    )
    db.commit()
    return user, session, session_token, csrf_token


def logout(db: Session, current: SessionRecord) -> None:
    """撤销当前 PostgreSQL 会话。"""
    current.revoked_at = datetime.now(UTC)
    db.commit()


def change_password(
    *,
    db: Session,
    current: SessionRecord,
    payload: ChangePasswordRequest,
    request_id: str,
) -> None:
    """验证旧密码后更新自身密码，并撤销当前会话以外的会话。"""
    discard_auth_heartbeat(db)
    user = db.scalar(select(User).where(User.id == current.user_id).with_for_update())
    if user is None or not verify_password(user.password_hash, payload.old_password):
        raise AppError("AUTH_REQUIRED", "旧密码错误", 401)
    user.password_hash = hash_password(payload.new_password)
    user.must_change_password = False
    user.revision += 1
    db.execute(
        sa_update(SessionRecord)
        .where(
            SessionRecord.user_id == user.id,
            SessionRecord.id != current.id,
            SessionRecord.revoked_at.is_(None),
        )
        .values(revoked_at=datetime.now(UTC))
    )
    append_audit(
        db,
        AuditEntry(
            actor_id=user.id,
            business_module=AuditModule.IDENTITY,
            action="user.password_changed",
            target_type="User",
            target_id=user.id,
            request_id=request_id,
            outcome=AuditOutcome.SUCCESS,
            result_message="密码修改完成",
        ),
    )
    db.commit()


def create_user(*, db: Session, payload: UserCreate, actor: User, request_id: str) -> User:
    """创建默认启用且首次登录必须修改临时密码的内部用户。"""
    username = payload.username.strip().lower()
    if db.scalar(select(User.id).where(User.username == username)) is not None:
        raise _user_username_conflict()
    user = User(
        username=username,
        display_name=payload.display_name.strip(),
        password_hash=hash_password(payload.temporary_password),
        account_type=payload.account_type.value,
        must_change_password=True,
    )
    db.add(user)
    try:
        db.flush()
    except IntegrityError as error:
        original = error.orig
        if (
            getattr(original, "sqlstate", None) == "23505"
            and getattr(getattr(original, "diag", None), "constraint_name", None)
            == "uq_users_username"
        ):
            db.rollback()
            raise _user_username_conflict() from error
        raise
    append_audit(
        db,
        AuditEntry(
            actor_id=actor.id,
            business_module=AuditModule.IDENTITY,
            action="user.created",
            target_type="User",
            target_id=user.id,
            request_id=request_id,
            outcome=AuditOutcome.SUCCESS,
            result_message="用户创建完成",
            details={"facts": {"account_type": payload.account_type.value}},
        ),
    )
    db.commit()
    return user


def _user_username_conflict() -> AppError:
    """构造用户名唯一冲突的统一领域错误，供预检和数据库竞态复用。"""
    return AppError(
        "USER_USERNAME_EXISTS",
        "用户名已存在",
        409,
        {
            "errors": [
                {
                    "loc": ["body", "username"],
                    "msg": "用户名已存在",
                    "type": "user_username_exists",
                }
            ]
        },
    )


def _update_user_locked(
    *,
    db: Session,
    user_id: uuid.UUID,
    expected_revision: int,
    payload: UserUpdate | None,
    is_active: bool,
    actor: User,
    request_id: str,
    source: str | None = None,
    require_status_change: bool = False,
) -> User:
    """在调用方持有用户表锁时统一执行行锁、状态约束、撤销和审计。"""
    user = db.scalar(select(User).where(User.id == user_id).with_for_update())
    if user is None:
        raise not_found("用户")
    if user.revision != expected_revision:
        raise AppError("REVISION_CONFLICT", "用户已被其他请求修改", 409)
    if require_status_change and user.is_active == is_active:
        raise AppError("INVALID_STATE_TRANSITION", "用户已经处于目标状态", 409)

    display_name = payload.display_name.strip() if payload is not None else user.display_name
    account_type = payload.account_type.value if payload is not None else user.account_type
    removes_active_admin = (
        user.account_type == "ADMIN"
        and user.is_active
        and (account_type != "ADMIN" or not is_active)
    )
    if removes_active_admin:
        active_admins = int(
            db.scalar(
                select(func.count())
                .select_from(User)
                .where(User.account_type == "ADMIN", User.is_active.is_(True))
            )
            or 0
        )
        if active_admins <= 1:
            raise AppError("LAST_ADMIN_REQUIRED", "系统必须保留至少一个有效管理员", 409)

    previous_display_name = user.display_name
    previous_account_type = user.account_type
    previous_is_active = user.is_active
    user.display_name = display_name
    user.account_type = account_type
    user.is_active = is_active
    user.revision += 1
    changes: list[dict[str, str | bool]] = []
    if user.display_name != previous_display_name:
        changes.append(
            {
                "field": "display_name",
                "before": previous_display_name,
                "after": user.display_name,
            }
        )
    if user.account_type != previous_account_type:
        changes.append(
            {
                "field": "account_type",
                "before": previous_account_type,
                "after": user.account_type,
            }
        )
    if user.is_active != previous_is_active:
        changes.append(
            {
                "field": "is_active",
                "before": previous_is_active,
                "after": user.is_active,
            }
        )
    facts: dict[str, str] = {}
    if source is not None:
        facts.update(
            {
                "source": source,
                "status": UserStatus.ENABLED.value if is_active else UserStatus.DISABLED.value,
            }
        )
    append_audit(
        db,
        AuditEntry(
            actor_id=actor.id,
            business_module=AuditModule.IDENTITY,
            action="user.updated",
            target_type="User",
            target_id=user.id,
            request_id=request_id,
            outcome=AuditOutcome.SUCCESS,
            result_message="用户资料更新完成",
            details={"changes": changes, "facts": facts},
        ),
    )
    if not user.is_active:
        db.execute(
            sa_update(SessionRecord)
            .where(SessionRecord.user_id == user.id, SessionRecord.revoked_at.is_(None))
            .values(revoked_at=datetime.now(UTC))
        )
    return user


def update_user(
    *,
    db: Session,
    user_id: uuid.UUID,
    payload: UserUpdate,
    actor: User,
    request_id: str,
) -> User:
    """以共享状态不变量更新单个用户并提交事务。"""
    discard_auth_heartbeat(db)
    db.execute(_USER_STATE_LOCK)
    user = _update_user_locked(
        db=db,
        user_id=user_id,
        expected_revision=payload.expected_revision,
        payload=payload,
        is_active=payload.is_active,
        actor=actor,
        request_id=request_id,
    )
    db.commit()
    return user


def bulk_update_user_status(
    *,
    db: Session,
    payload: UserBulkStatusRequest,
    actor: User,
    request_id: str,
) -> tuple[list[User], list[UserBulkStatusFailure]]:
    """按 UUID 稳定加锁，保留逐项预期失败并原子回滚意外错误。"""
    discard_auth_heartbeat(db)
    db.execute(_USER_STATE_LOCK)
    succeeded: dict[uuid.UUID, User] = {}
    failures: dict[uuid.UUID, UserBulkStatusFailure] = {}
    target_is_active = payload.status == UserStatus.ENABLED
    for item in sorted(payload.items, key=lambda value: value.user_id.int):
        try:
            succeeded[item.user_id] = _update_user_locked(
                db=db,
                user_id=item.user_id,
                expected_revision=item.expected_revision,
                payload=None,
                is_active=target_is_active,
                actor=actor,
                request_id=request_id,
                source="BULK_STATUS",
                require_status_change=True,
            )
        except AppError as error:
            if error.code not in _BULK_ITEM_ERROR_CODES:
                raise
            failures[item.user_id] = UserBulkStatusFailure(
                user_id=item.user_id,
                code=error.code,
                message=error.message,
            )
    db.commit()
    return (
        [succeeded[item.user_id] for item in payload.items if item.user_id in succeeded],
        [failures[item.user_id] for item in payload.items if item.user_id in failures],
    )


def delete_user(
    *,
    db: Session,
    user_id: uuid.UUID,
    expected_revision: int,
    actor: User,
    request_id: str,
) -> None:
    """删除已停用且没有业务历史引用的用户。"""
    discard_auth_heartbeat(db)
    db.execute(_USER_STATE_LOCK)
    user = db.scalar(select(User).where(User.id == user_id).with_for_update())
    if user is None:
        raise not_found("用户")
    if user.revision != expected_revision:
        raise AppError("REVISION_CONFLICT", "用户已被其他请求修改", 409)
    if user.is_active:
        raise AppError("USER_ACTIVE", "启用用户不能删除，请先停用账号", 409)
    reference_count = _user_business_reference_counts(db, [user.id]).get(user.id, 0)
    if reference_count:
        raise in_use(
            "USER_IN_USE",
            "用户",
            [("USER_BUSINESS_HISTORY", "业务历史", reference_count)],
        )

    account_type = user.account_type
    db.execute(
        select(func.set_config("partsignal.user_delete_id", str(user_id), True))
    )
    db.delete(user)
    try:
        db.flush()
    except IntegrityError as error:
        if getattr(error.orig, "sqlstate", None) != "23503":
            raise
        db.rollback()
        raise AppError("USER_IN_USE", "用户仍有业务历史引用，不能删除", 409) from error

    append_audit(
        db,
        AuditEntry(
            actor_id=actor.id,
            business_module=AuditModule.IDENTITY,
            action="user.deleted",
            target_type="User",
            target_id=user_id,
            request_id=request_id,
            outcome=AuditOutcome.SUCCESS,
            result_message="用户已删除",
            details={"facts": {"account_type": account_type, "status": "DISABLED"}},
        ),
    )
    db.commit()


def reset_user_password(
    *,
    db: Session,
    user_id: uuid.UUID,
    payload: ResetPasswordRequest,
    actor: User,
    request_id: str,
) -> User:
    """为其他用户设置临时密码，并立即撤销其全部会话。"""
    discard_auth_heartbeat(db)
    if user_id == actor.id:
        raise AppError("VALIDATION_ERROR", "管理员必须通过自助改密修改自己的密码", 422)
    user = db.scalar(select(User).where(User.id == user_id).with_for_update())
    if user is None:
        raise not_found("用户")
    if user.revision != payload.expected_revision:
        raise AppError("REVISION_CONFLICT", "用户已被其他请求修改", 409)
    user.password_hash = hash_password(payload.temporary_password)
    user.must_change_password = True
    user.revision += 1
    db.execute(
        sa_update(SessionRecord)
        .where(SessionRecord.user_id == user.id, SessionRecord.revoked_at.is_(None))
        .values(revoked_at=datetime.now(UTC))
    )
    append_audit(
        db,
        AuditEntry(
            actor_id=actor.id,
            business_module=AuditModule.IDENTITY,
            action="user.password_reset",
            target_type="User",
            target_id=user.id,
            request_id=request_id,
            outcome=AuditOutcome.SUCCESS,
            result_message="用户临时密码重置完成",
        ),
    )
    db.commit()
    return user
