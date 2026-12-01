"""产品身份、规范化事实工作区与事实版本的应用服务。"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime
from typing import Any, Literal

from sqlalchemy import String, and_, case, cast, delete, exists, func, literal, select, union_all
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session
from sqlalchemy.sql.elements import ColumnElement

import app.models as _all_models  # noqa: F401
from app.audit import append_audit
from app.audit_types import AuditEntry, AuditModule, AuditOutcome
from app.db import Base
from app.errors import AppError, in_use, not_found
from app.models.article_ai_jobs import ArticleAiDraftJob
from app.models.articles import Article, ArticleAiGenerationSnapshot, ProductMaterialAttachment
from app.models.campaign import ContentCampaignProduct
from app.models.content import ContentTask, ContentVersion
from app.models.geo_analysis import GeoAnalysisFactVersion
from app.models.geo_catalog import GeoSubject
from app.models.geo_files import GeoObservation
from app.models.identity import User
from app.models.product_facts import (
    FactReviewRecord,
    FactVersion,
    Product,
)
from app.schemas.product_facts import (
    FactReviewSubmissionRequest,
    ProductCreate,
    ProductFactHistoryItem,
    ProductFactHistoryList,
    ProductFactsConfirmReviewRequest,
    ProductFactsDraft,
    ProductFactsDraftUpdate,
    ProductFactsFreshness,
    ProductFactsProductContext,
    ProductFactStatus,
    ProductList,
    ProductListItem,
    ProductOut,
    ProductSort,
    ProductUpdate,
    ProductWorkflowStage,
)


def normalize_identity(value: str) -> str:
    """以大小写和常见分隔符无关的形式比较型号身份。"""
    return "".join(character for character in value.casefold().strip() if character.isalnum())


def _is_fact_review_pending_integrity_error(error: IntegrityError) -> bool:
    """只识别待审核事实版本 partial unique 的结构化 PostgreSQL diagnostics。"""
    original = getattr(error, "orig", None)
    diagnostic = getattr(original, "diag", None)
    return (
        getattr(original, "sqlstate", None) == "23505"
        and getattr(diagnostic, "constraint_name", None)
        == "uq_fact_versions_one_pending_per_product"
    )


def _product_identity_conflict(db: Session, error: IntegrityError) -> None:
    """只把已确认的产品身份唯一约束映射为稳定字段错误。"""
    constraint_name = getattr(getattr(error.orig, "diag", None), "constraint_name", None)
    if constraint_name != "uq_products_normalized_brand":
        raise error
    db.rollback()
    message = "品牌与产品型号组合已存在"
    raise AppError(
        "PRODUCT_ALREADY_EXISTS",
        message,
        409,
        {
            "errors": [
                {
                    "loc": ["body", "part_number"],
                    "msg": message,
                    "type": "product_already_exists",
                },
                {
                    "loc": ["body", "brand"],
                    "msg": message,
                    "type": "product_already_exists",
                },
            ]
        },
    ) from error


def _utc(value: datetime | None) -> datetime | None:
    if value is None:
        return None
    return value.astimezone(UTC) if value.tzinfo is not None else value.replace(tzinfo=UTC)


def db_utc_now(db: Session) -> datetime:
    """读取 PostgreSQL 事务时钟并规范为 UTC，供新鲜度投影与复核写入共用。"""
    value = db.scalar(select(func.now()))
    normalized = _utc(value) if isinstance(value, datetime) else None
    return normalized if normalized is not None else datetime.now(UTC)


def product_facts_freshness(
    next_review_at: datetime | None, *, now: datetime | None = None
) -> ProductFactsFreshness:
    """根据下次复核时间实时计算事实新鲜度状态。"""
    if next_review_at is None:
        return ProductFactsFreshness.UNSET
    reference_now = _utc(now) or datetime.now(UTC)
    target = _utc(next_review_at)
    assert target is not None
    return (
        ProductFactsFreshness.OVERDUE
        if target <= reference_now
        else ProductFactsFreshness.FRESH
    )


def product_workflow(
    product: Product,
    latest: FactVersion | None,
    *,
    has_pending: bool,
) -> tuple[
    ProductWorkflowStage,
    Literal[
        "ENTER_FACTS",
        "SUBMIT_FACT_REVIEW",
        "REVIEW_FACT",
        "REVISE_FACT",
        "CREATE_CONTENT_TASK",
        "VIEW_FACT_HISTORY",
    ],
]:
    """从唯一工作区与事实版本投影产品流程。"""
    if product.status == "RETIRED":
        return ProductWorkflowStage.RETIRED, "VIEW_FACT_HISTORY"
    if not product.facts_body_markdown.strip():
        return ProductWorkflowStage.FACTS_EMPTY, "ENTER_FACTS"
    if has_pending:
        return ProductWorkflowStage.FACT_REVIEW_PENDING, "REVIEW_FACT"
    if latest is not None and (
        latest.body_markdown == product.facts_body_markdown
        and latest.classification == product.facts_classification
        and latest.source_reference == product.facts_source_reference
        and _utc(latest.verified_at) == _utc(product.facts_verified_at)
        and latest.applicable_region == product.facts_applicable_region
        and latest.content_restrictions == product.facts_content_restrictions
        and latest.approved_claims_summary == product.facts_approved_claims_summary
    ):
        if latest.status == "CHANGES_REQUESTED":
            return ProductWorkflowStage.FACT_CHANGES_REQUESTED, "REVISE_FACT"
        if latest.status == "APPROVED":
            return ProductWorkflowStage.FACT_APPROVED, "CREATE_CONTENT_TASK"
    return ProductWorkflowStage.FACTS_EDITING, "SUBMIT_FACT_REVIEW"


# 统一维护所有直接引用 products.id 的业务表外键，供列表/详情删除投影与 delete_product 共享。
PRODUCT_DELETION_REFERENCES: tuple[tuple[type[Any], Any, str, str], ...] = (
    (FactVersion, FactVersion.product_id, "FACT_VERSION", "事实版本"),
    (ContentTask, ContentTask.product_id, "CONTENT_TASK", "内容任务"),
    (GeoObservation, GeoObservation.product_id, "GEO_OBSERVATION", "GEO 观测"),
    (GeoSubject, GeoSubject.product_id, "GEO_SUBJECT", "GEO 监测对象"),
    (ContentCampaignProduct, ContentCampaignProduct.product_id, "CONTENT_CAMPAIGN", "内容活动"),
    (
        ProductMaterialAttachment,
        ProductMaterialAttachment.product_id,
        "PRODUCT_MATERIAL",
        "产品资料附件",
    ),
    (Article, Article.product_id, "ARTICLE", "文章台账"),
    (
        ArticleAiGenerationSnapshot,
        ArticleAiGenerationSnapshot.product_id,
        "ARTICLE_AI_GENERATION",
        "文章 AI 生稿快照",
    ),
    (
        ArticleAiDraftJob,
        ArticleAiDraftJob.product_id,
        "ARTICLE_AI_GENERATION_JOB",
        "文章 AI 生稿任务",
    ),
)


def registered_product_reference_columns() -> frozenset[tuple[str, str]]:
    """返回 PRODUCT_DELETION_REFERENCES 登记的 (表名, 列名) 集合。"""
    return frozenset(
        (model.__tablename__, col.key) for model, col, _, _ in PRODUCT_DELETION_REFERENCES
    )


def discover_product_foreign_keys() -> frozenset[tuple[str, str]]:
    """从 SQLAlchemy metadata 枚举所有指向 products.id 的外键列。"""
    discovered: set[tuple[str, str]] = set()
    for table in Base.metadata.tables.values():
        for fk in table.foreign_keys:
            if fk.column.table.name == Product.__tablename__ and fk.column.name == "id":
                discovered.add((table.name, fk.parent.name))
    return frozenset(discovered)


def assert_product_references_complete() -> None:
    """校验 PRODUCT_DELETION_REFERENCES 与 metadata 外键严格一致，防止新增产品引用漏检。"""
    registered = registered_product_reference_columns()
    discovered = discover_product_foreign_keys()
    missing = sorted(discovered - registered)
    extra = sorted(registered - discovered)
    if missing or extra:
        raise RuntimeError(
            "PRODUCT_DELETION_REFERENCES 与 SQLAlchemy products.id 外键不一致："
            f"missing={missing} extra={extra}"
        )


def products_out(
    db: Session,
    products: list[Product],
    *,
    can_delete: bool,
    now: datetime | None = None,
) -> list[ProductListItem]:
    """批量投影产品流程、事实摘要与无引用删除动作。"""
    if not products:
        return []
    product_ids = [product.id for product in products]
    direct_references = union_all(
        *(
            select(
                col.label("resource_id"),
                literal(blocker_type).label("blocker_type"),
            ).where(col.in_(product_ids))
            for _, col, blocker_type, _ in PRODUCT_DELETION_REFERENCES
        )
    ).subquery()
    reference_counts = {
        (resource_id, blocker_type): int(count)
        for resource_id, blocker_type, count in db.execute(
            select(
                direct_references.c.resource_id,
                direct_references.c.blocker_type,
                func.count(),
            ).group_by(
                direct_references.c.resource_id,
                direct_references.c.blocker_type,
            )
        ).tuples()
    }
    versions = list(
        db.scalars(
            select(FactVersion)
            .where(FactVersion.product_id.in_(product_ids))
            .order_by(FactVersion.product_id, FactVersion.version.desc())
        )
    )
    latest_by_product: dict[uuid.UUID, FactVersion] = {}
    pending_by_product: dict[uuid.UUID, FactVersion] = {}
    for version in versions:
        latest_by_product.setdefault(version.product_id, version)
        if version.status == "PENDING_REVIEW":
            pending_by_product[version.product_id] = version
    review_activity = {
        product_id: reviewed_at
        for product_id, reviewed_at in db.execute(
            select(FactVersion.product_id, func.max(FactReviewRecord.created_at))
            .join(FactReviewRecord, FactReviewRecord.fact_version_id == FactVersion.id)
            .where(FactVersion.product_id.in_(product_ids))
            .group_by(FactVersion.product_id)
        ).tuples()
    }

    reference_now = _utc(now) if now is not None else datetime.now(UTC)
    items: list[ProductListItem] = []
    for product in products:
        blockers = [
            {"type": blocker_type, "count": count}
            for _, _, blocker_type, _ in PRODUCT_DELETION_REFERENCES
            if (count := reference_counts.get((product.id, blocker_type), 0))
        ]
        actions = ["UPDATE"]
        if can_delete and not blockers:
            actions.append("DELETE")
        latest = latest_by_product.get(product.id)
        workflow_stage, primary_task = product_workflow(
            product,
            latest,
            has_pending=product.id in pending_by_product,
        )
        payload = {
            field: getattr(product, field)
            for field in ProductOut.model_fields
            if field
            not in {
                "available_actions",
                "deletion",
                "workflow_stage",
                "primary_task",
                "facts_freshness",
            }
        }
        payload["available_actions"] = actions
        payload["deletion"] = {"blockers": blockers} if can_delete else None
        payload["workflow_stage"] = workflow_stage
        payload["primary_task"] = primary_task
        payload["facts_freshness"] = product_facts_freshness(
            product.next_review_at, now=reference_now
        )
        payload["fact_status"] = latest.status if latest else "NOT_ENTERED"
        payload["current_fact"] = (
            {"version": latest.version, "status": latest.status} if latest else None
        )
        activity_times = [
            timestamp
            for timestamp in (
                product.updated_at,
                latest.created_at if latest else None,
                latest.approved_at if latest else None,
                review_activity.get(product.id),
            )
            if isinstance(timestamp, datetime)
        ]
        payload["updated_at"] = max(activity_times)
        items.append(ProductListItem.model_validate(payload))
    return items


def product_out(
    db: Session,
    product: Product,
    *,
    can_delete: bool,
    now: datetime | None = None,
) -> ProductOut:
    """投影单个产品及其当前动作。"""
    item = products_out(db, [product], can_delete=can_delete, now=now)[0]
    return ProductOut.model_validate(
        {field: getattr(item, field) for field in ProductOut.model_fields}
    )


def _latest_fact_subquery() -> Any:
    """每个产品按最大 version 定位最新事实版本，与 products_out 语义保持一致。"""
    return (
        select(
            FactVersion.product_id.label("product_id"),
            FactVersion.id.label("fact_id"),
            FactVersion.status.label("status"),
            FactVersion.body_markdown.label("body_markdown"),
            FactVersion.classification.label("classification"),
            FactVersion.source_reference.label("source_reference"),
            FactVersion.verified_at.label("verified_at"),
            FactVersion.applicable_region.label("applicable_region"),
            FactVersion.content_restrictions.label("content_restrictions"),
            FactVersion.approved_claims_summary.label("approved_claims_summary"),
            FactVersion.created_at.label("created_at"),
            FactVersion.approved_at.label("approved_at"),
        )
        .distinct(FactVersion.product_id)
        .order_by(FactVersion.product_id.asc(), FactVersion.version.desc())
        .subquery("latest_fact")
    )


def _product_workflow_stage_sql(latest_fact: Any) -> ColumnElement[str]:
    """与 product_workflow 逐分支等价的 SQL 表达式，用于下推 workflow_stage 筛选。"""
    has_pending = exists(
        select(literal(1)).where(
            FactVersion.product_id == Product.id,
            FactVersion.status == "PENDING_REVIEW",
        )
    )
    matches_latest = and_(
        latest_fact.c.fact_id.is_not(None),
        latest_fact.c.body_markdown == Product.facts_body_markdown,
        latest_fact.c.classification == Product.facts_classification,
        latest_fact.c.source_reference.is_not_distinct_from(Product.facts_source_reference),
        latest_fact.c.verified_at.is_not_distinct_from(Product.facts_verified_at),
        latest_fact.c.applicable_region.is_not_distinct_from(Product.facts_applicable_region),
        latest_fact.c.content_restrictions.is_not_distinct_from(
            Product.facts_content_restrictions
        ),
        latest_fact.c.approved_claims_summary.is_not_distinct_from(
            Product.facts_approved_claims_summary
        ),
    )
    return case(
        (Product.status == "RETIRED", literal(ProductWorkflowStage.RETIRED.value)),
        (
            ~Product.facts_body_markdown.op("~")(r"[^[:space:]]"),
            literal(ProductWorkflowStage.FACTS_EMPTY.value),
        ),
        (has_pending, literal(ProductWorkflowStage.FACT_REVIEW_PENDING.value)),
        (
            and_(matches_latest, latest_fact.c.status == "CHANGES_REQUESTED"),
            literal(ProductWorkflowStage.FACT_CHANGES_REQUESTED.value),
        ),
        (
            and_(matches_latest, latest_fact.c.status == "APPROVED"),
            literal(ProductWorkflowStage.FACT_APPROVED.value),
        ),
        else_=literal(ProductWorkflowStage.FACTS_EDITING.value),
    )


def list_products(
    *,
    db: Session,
    can_delete: bool,
    page: int,
    page_size: int,
    search: str | None,
    sort: ProductSort,
    fact_status: ProductFactStatus | None,
    workflow_stage: ProductWorkflowStage | None,
    now: datetime | None = None,
) -> ProductList:
    """将搜索、事实状态/流程筛选、排序、计数与分页下推至 SQL，仅投影当前页产品。"""
    latest_fact = _latest_fact_subquery()
    filters: list[ColumnElement[bool]] = []
    if search is not None and (term := search.strip()):
        escaped = term.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
        pattern = f"%{escaped}%"
        filters.append(
            Product.part_number.ilike(pattern, escape="\\")
            | Product.brand.ilike(pattern, escape="\\")
        )
    if fact_status is not None:
        fact_status_expr = func.coalesce(latest_fact.c.status, literal("NOT_ENTERED"))
        filters.append(fact_status_expr == fact_status.value)
    if workflow_stage is not None:
        filters.append(_product_workflow_stage_sql(latest_fact) == workflow_stage.value)

    count_query = (
        select(func.count(Product.id))
        .select_from(Product)
        .outerjoin(latest_fact, latest_fact.c.product_id == Product.id)
    )
    if filters:
        count_query = count_query.where(*filters)
    total = int(db.scalar(count_query) or 0)
    offset = (page - 1) * page_size
    if total == 0 or offset >= total:
        return ProductList(items=[], page=page, page_size=page_size, total=total)

    page_query = select(Product).outerjoin(latest_fact, latest_fact.c.product_id == Product.id)
    if filters:
        page_query = page_query.where(*filters)

    id_tie_breaker = cast(Product.id, String).asc()
    if sort == ProductSort.MODEL_ASC:
        page_query = page_query.order_by(
            func.lower(Product.part_number).asc(),
            func.lower(Product.brand).asc(),
            id_tie_breaker,
        )
    elif sort == ProductSort.MODEL_DESC:
        page_query = page_query.order_by(
            func.lower(Product.part_number).desc(),
            func.lower(Product.brand).desc(),
            id_tie_breaker,
        )
    else:
        review_activity = (
            select(
                FactVersion.product_id.label("product_id"),
                func.max(FactReviewRecord.created_at).label("max_reviewed_at"),
            )
            .join(FactReviewRecord, FactReviewRecord.fact_version_id == FactVersion.id)
            .group_by(FactVersion.product_id)
            .subquery("review_activity")
        )
        page_query = page_query.outerjoin(
            review_activity, review_activity.c.product_id == Product.id
        )
        effective_updated_at = func.greatest(
            Product.updated_at,
            func.coalesce(latest_fact.c.created_at, Product.updated_at),
            func.coalesce(latest_fact.c.approved_at, Product.updated_at),
            func.coalesce(review_activity.c.max_reviewed_at, Product.updated_at),
        )
        order_expr = (
            effective_updated_at.desc()
            if sort == ProductSort.UPDATED_DESC
            else effective_updated_at.asc()
        )
        page_query = page_query.order_by(order_expr, id_tie_breaker)

    page_products = list(db.scalars(page_query.offset(offset).limit(page_size)))
    return ProductList(
        items=products_out(db, page_products, can_delete=can_delete, now=now),
        page=page,
        page_size=page_size,
        total=total,
    )


def list_product_fact_history(
    *,
    db: Session,
    product_id: uuid.UUID,
    page: int,
    page_size: Literal[10, 20, 50],
) -> ProductFactHistoryList:
    """返回带产品上下文的窄事实历史分页投影。"""
    product = db.get(Product, product_id)
    if product is None:
        raise not_found("产品")

    versions = list(
        db.scalars(
            select(FactVersion)
            .where(FactVersion.product_id == product_id)
            .order_by(FactVersion.version.desc())
            .offset((page - 1) * page_size)
            .limit(page_size)
        )
    )
    latest = db.scalar(
        select(FactVersion)
        .where(FactVersion.product_id == product_id)
        .order_by(FactVersion.version.desc())
        .limit(1)
    )
    has_pending = (
        db.scalar(
            select(FactVersion.id)
            .where(
                FactVersion.product_id == product_id,
                FactVersion.status == "PENDING_REVIEW",
            )
            .limit(1)
        )
        is not None
    )
    workflow_stage, _primary_task = product_workflow(
        product,
        latest,
        has_pending=has_pending,
    )
    total = int(
        db.scalar(
            select(func.count())
            .select_from(FactVersion)
            .where(FactVersion.product_id == product_id)
        )
        or 0
    )
    return ProductFactHistoryList(
        product=ProductFactsProductContext.model_validate(
            {
                "id": product.id,
                "part_number": product.part_number,
                "brand": product.brand,
                "category": product.category,
                "status": product.status,
                "workflow_stage": workflow_stage,
            }
        ),
        items=[ProductFactHistoryItem.model_validate(version) for version in versions],
        page=page,
        page_size=page_size,
        total=total,
    )


def product_facts_draft_out(
    db: Session, product: Product, *, now: datetime | None = None
) -> ProductFactsDraft:
    """投影单次请求可完整绘制的事实工作区。"""
    versions = list(
        db.scalars(
            select(FactVersion)
            .where(FactVersion.product_id == product.id)
            .order_by(FactVersion.version.desc())
        )
    )
    latest = versions[0] if versions else None
    approved = next((version for version in versions if version.status == "APPROVED"), None)
    pending = (
        latest
        if latest is not None and latest.status in {"PENDING_REVIEW", "CHANGES_REQUESTED"}
        else None
    )
    has_pending = any(version.status == "PENDING_REVIEW" for version in versions)
    workflow_stage, _primary_task = product_workflow(
        product,
        latest,
        has_pending=has_pending,
    )
    actions: list[Literal["SAVE", "SUBMIT_REVIEW", "CONFIRM_REVIEW"]] = (
        [] if product.status == "RETIRED" else ["SAVE"]
    )
    if product.facts_body_markdown.strip() and not has_pending and actions:
        actions.append("SUBMIT_REVIEW")
    if approved is not None and not has_pending and actions:
        actions.append("CONFIRM_REVIEW")
    return ProductFactsDraft.model_validate(
        {
            "product_id": product.id,
            "product": {
                "id": product.id,
                "part_number": product.part_number,
                "brand": product.brand,
                "category": product.category,
                "status": product.status,
                "workflow_stage": workflow_stage,
            },
            "body_markdown": product.facts_body_markdown,
            "classification": product.facts_classification,
            "source_owner": product.source_owner,
            "source_reference": product.facts_source_reference,
            "verified_at": product.facts_verified_at,
            "next_review_at": product.next_review_at,
            "applicable_region": product.facts_applicable_region,
            "content_restrictions": product.facts_content_restrictions,
            "approved_claims_summary": product.facts_approved_claims_summary,
            "last_reviewed_at": product.last_reviewed_at,
            "last_reviewed_by": product.last_reviewed_by,
            "facts_freshness": product_facts_freshness(product.next_review_at, now=now),
            "approved_fact": (
                {"version": approved.version, "status": approved.status}
                if approved is not None
                else None
            ),
            "pending_fact": (
                {"version": pending.version, "status": pending.status}
                if pending is not None
                else None
            ),
            "revision": product.facts_revision,
            "available_actions": actions,
        }
    )


def create_product(*, db: Session, payload: ProductCreate, actor: User, request_id: str) -> Product:
    """创建公司产品，不推断任何产品参数。"""
    product = Product(
        part_number=payload.part_number,
        normalized_part_number=normalize_identity(payload.part_number),
        brand=payload.brand,
        normalized_brand=normalize_identity(payload.brand),
        category=payload.category,
        summary=(payload.summary or "").strip(),
        datasheet_url=payload.datasheet_url.strip() if payload.datasheet_url else None,
    )
    db.add(product)
    try:
        db.flush()
    except IntegrityError as error:
        _product_identity_conflict(db, error)
    append_audit(
        db,
        AuditEntry(
            actor_id=actor.id,
            business_module=AuditModule.PRODUCT_FACTS,
            action="product.created",
            target_type="Product",
            target_id=product.id,
            request_id=request_id,
            outcome=AuditOutcome.SUCCESS,
            result_message="产品已创建",
            details={"facts": {"status": product.status, "revision": product.revision}},
        ),
    )
    db.commit()
    return product


def update_product(
    *,
    db: Session,
    product_id: uuid.UUID,
    payload: ProductUpdate,
    actor: User,
    request_id: str,
) -> Product:
    """以 revision 更新产品，并保护已有批准事实的产品身份。"""
    product = db.scalar(select(Product).where(Product.id == product_id).with_for_update())
    if product is None:
        raise not_found("产品")
    if product.revision != payload.expected_revision:
        raise AppError("REVISION_CONFLICT", "产品已被其他请求修改", 409)
    identity_changed = (
        product.part_number != payload.part_number.strip()
        or product.brand != payload.brand.strip()
        or product.category != payload.category.strip()
    )
    if identity_changed and db.scalar(
        select(FactVersion.id)
        .where(
            FactVersion.product_id == product.id,
            FactVersion.status.in_(["APPROVED", "RETIRED"]),
        )
        .limit(1)
    ):
        raise AppError(
            "IMMUTABLE_VERSION",
            "产品已有批准事实版本，型号、品牌和分类不能原地修改",
            409,
        )
    product.part_number = payload.part_number.strip()
    product.normalized_part_number = normalize_identity(payload.part_number)
    product.brand = payload.brand.strip()
    product.normalized_brand = normalize_identity(payload.brand)
    product.category = payload.category.strip()
    product.status = payload.status.value
    if payload.summary is not None:
        product.summary = payload.summary.strip()
    if payload.datasheet_url is not None:
        product.datasheet_url = payload.datasheet_url.strip() or None
    product.revision += 1
    try:
        db.flush()
    except IntegrityError as error:
        _product_identity_conflict(db, error)
    append_audit(
        db,
        AuditEntry(
            actor_id=actor.id,
            business_module=AuditModule.PRODUCT_FACTS,
            action="product.updated",
            target_type="Product",
            target_id=product.id,
            request_id=request_id,
            outcome=AuditOutcome.SUCCESS,
            result_message="产品基本信息已更新",
            details={"facts": {"status": product.status, "revision": product.revision}},
        ),
    )
    db.commit()
    return product


def delete_product(
    *,
    db: Session,
    product_id: uuid.UUID,
    expected_revision: int,
    actor: User,
    request_id: str,
) -> None:
    """仅删除客户端当前读取且没有历史引用的产品。"""
    product = db.scalar(select(Product).where(Product.id == product_id).with_for_update())
    if product is None:
        raise not_found("产品")
    if product.revision != expected_revision:
        raise AppError("REVISION_CONFLICT", "产品已被其他请求修改", 409)
    assert_product_references_complete()
    references = [
        (
            blocker_type,
            label,
            int(db.scalar(select(func.count()).select_from(model).where(col == product.id)) or 0),
        )
        for model, col, blocker_type, label in PRODUCT_DELETION_REFERENCES
    ]
    if any(count for _, _, count in references):
        raise in_use("PRODUCT_IN_USE", "产品", references)
    append_audit(
        db,
        AuditEntry(
            actor_id=actor.id,
            business_module=AuditModule.PRODUCT_FACTS,
            action="product.deleted",
            target_type="Product",
            target_id=product.id,
            request_id=request_id,
            outcome=AuditOutcome.SUCCESS,
            result_message="产品已删除",
            details={"facts": {"status": product.status}},
        ),
    )
    db.delete(product)
    try:
        db.commit()
    except IntegrityError as error:
        if getattr(error.orig, "sqlstate", None) == "23503":
            db.rollback()
            concurrent_refs = [
                (
                    blocker_type,
                    label,
                    int(
                        db.scalar(select(func.count()).select_from(model).where(col == product_id))
                        or 0
                    ),
                )
                for model, col, blocker_type, label in PRODUCT_DELETION_REFERENCES
            ]
            if not any(count for _, _, count in concurrent_refs):
                concurrent_refs = [("ARTICLE", "关联业务记录", 1)]
            raise in_use("PRODUCT_IN_USE", "产品", concurrent_refs) from None
        raise


def delete_fact_version(
    *, db: Session, fact_version_id: uuid.UUID, actor: User, request_id: str
) -> None:
    """删除无业务引用的事实版本，并在同一事务清理其审核记录。"""
    version = db.scalar(
        select(FactVersion).where(FactVersion.id == fact_version_id).with_for_update()
    )
    if version is None:
        raise not_found("事实版本")
    references = [
        (
            "CONTENT_TASK",
            "内容任务",
            int(
                db.scalar(
                    select(func.count())
                    .select_from(ContentTask)
                    .where(ContentTask.fact_version_id == version.id)
                )
                or 0
            ),
        ),
        (
            "CONTENT_VERSION",
            "内容版本",
            int(
                db.scalar(
                    select(func.count())
                    .select_from(ContentVersion)
                    .where(ContentVersion.fact_version_id == version.id)
                )
                or 0
            ),
        ),
        (
            "GEO_ANALYSIS",
            "GEO 分析历史",
            int(db.scalar(select(func.count()).select_from(GeoAnalysisFactVersion)
                .where(GeoAnalysisFactVersion.fact_version_id == version.id)) or 0),
        ),
    ]
    if any(count for _, _, count in references):
        raise in_use("FACT_VERSION_IN_USE", "事实版本", references)
    review_record_count = int(
        db.scalar(
            select(func.count())
            .select_from(FactReviewRecord)
            .where(FactReviewRecord.fact_version_id == version.id)
        )
        or 0
    )
    append_audit(
        db,
        AuditEntry(
            actor_id=actor.id,
            business_module=AuditModule.PRODUCT_FACTS,
            action="fact_version.deleted",
            target_type="FactVersion",
            target_id=version.id,
            request_id=request_id,
            outcome=AuditOutcome.SUCCESS,
            result_message="事实版本已删除",
            details={
                "facts": {
                    "product_id": str(version.product_id),
                    "version": version.version,
                    "status": version.status,
                    "review_record_count": review_record_count,
                }
            },
        ),
    )
    # 专用触发器只在本事务内放行当前父版本的从属审核记录，提交或回滚后自动清除。
    db.scalar(select(func.set_config("partsignal.fact_version_delete_id", str(version.id), True)))
    db.execute(delete(FactReviewRecord).where(FactReviewRecord.fact_version_id == version.id))
    db.delete(version)
    db.commit()


def replace_product_facts(
    *,
    db: Session,
    product_id: uuid.UUID,
    payload: ProductFactsDraftUpdate,
    actor: User,
    request_id: str,
) -> ProductFactsDraft:
    """使用乐观锁原样保存产品的唯一 Markdown 事实工作区。"""
    product = db.scalar(select(Product).where(Product.id == product_id).with_for_update())
    if product is None:
        raise not_found("产品")
    if product.status != "ACTIVE":
        raise AppError("INVALID_STATE_TRANSITION", "已停用产品不能保存事实工作区", 409)
    if product.facts_revision != payload.expected_revision:
        raise AppError("REVISION_CONFLICT", "事实工作区已被其他请求修改", 409)
    if not payload.body_markdown.strip():
        raise AppError("VALIDATION_ERROR", "产品事实 Markdown 不能为空", 422)
    product.facts_body_markdown = payload.body_markdown
    product.facts_classification = payload.classification.value
    product.source_owner = payload.source_owner
    product.facts_source_reference = payload.source_reference
    product.facts_verified_at = _utc(payload.verified_at)
    product.next_review_at = _utc(payload.next_review_at)
    product.facts_applicable_region = payload.applicable_region
    product.facts_content_restrictions = payload.content_restrictions
    product.facts_approved_claims_summary = payload.approved_claims_summary
    product.facts_updated_at = db_utc_now(db)
    product.facts_updated_by = actor.id
    product.facts_revision += 1
    db.flush()
    result = product_facts_draft_out(db, product, now=db_utc_now(db))
    db.commit()
    return result


def confirm_product_facts_review(
    *,
    db: Session,
    product_id: uuid.UUID,
    payload: ProductFactsConfirmReviewRequest,
    actor: User,
    request_id: str,
) -> ProductFactsDraft:
    """确认当前已批准事实无需改动，仅延期下次复核时间并写低敏审计。"""
    product = db.scalar(select(Product).where(Product.id == product_id).with_for_update())
    if product is None:
        raise not_found("产品")
    if product.status != "ACTIVE":
        raise AppError("INVALID_STATE_TRANSITION", "已停用产品不能确认事实复核", 409)
    if product.facts_revision != payload.expected_revision:
        raise AppError("REVISION_CONFLICT", "事实工作区已被其他请求修改", 409)
    if (
        db.scalar(
            select(FactVersion.id).where(
                FactVersion.product_id == product.id,
                FactVersion.status == "PENDING_REVIEW",
            )
        )
        is not None
    ):
        raise AppError("FACT_REVIEW_PENDING", "该产品已有待审核事实版本，请先完成审核", 409)
    # 沿既有无死锁锁序 Product -> FactVersion 锁定 APPROVED 版本（FOR SHARE），
    # 阻断并发 retire / delete 在提交前抽走唯一已批准版本。
    approved_versions = list(
        db.scalars(
            select(FactVersion)
            .where(
                FactVersion.product_id == product.id,
                FactVersion.status == "APPROVED",
            )
            .order_by(FactVersion.id)
            .with_for_update(read=True)
        )
    )
    if not approved_versions:
        raise AppError(
            "INVALID_STATE_TRANSITION",
            "该产品尚无已批准事实版本，无法执行无变更复核延期",
            409,
        )
    db_now = db_utc_now(db)
    target_next_review = _utc(payload.next_review_at)
    assert target_next_review is not None
    if target_next_review <= db_now:
        raise AppError(
            "VALIDATION_ERROR",
            "下次复核时间必须晚于当前时间",
            422,
            details={
                "errors": [
                    {
                        "loc": ["body", "next_review_at"],
                        "msg": "下次复核时间必须晚于当前时间",
                        "type": "value_error",
                    }
                ]
            },
        )
    product.next_review_at = target_next_review
    product.last_reviewed_at = db_now
    product.last_reviewed_by = actor.id
    product.facts_revision += 1
    db.flush()
    append_audit(
        db,
        AuditEntry(
            actor_id=actor.id,
            business_module=AuditModule.PRODUCT_FACTS,
            action="product_facts.review_confirmed",
            target_type="Product",
            target_id=product.id,
            request_id=request_id,
            outcome=AuditOutcome.SUCCESS,
            result_message="已确认产品事实无变更并延期下次复核时间",
            details={
                "facts": {
                    "product_id": str(product.id),
                    "revision": product.facts_revision,
                    "status": product.status,
                }
            },
        ),
    )
    result = product_facts_draft_out(db, product, now=db_now)
    db.commit()
    return result


def submit_fact_review(
    *,
    db: Session,
    product_id: uuid.UUID,
    payload: FactReviewSubmissionRequest,
    actor: User,
    request_id: str,
) -> FactVersion:
    """锁定事实工作区并直接创建一条待审核不可变快照。"""
    product = db.scalar(select(Product).where(Product.id == product_id).with_for_update())
    if product is None:
        raise not_found("产品")
    if product.status != "ACTIVE":
        raise AppError("INVALID_STATE_TRANSITION", "已停用产品不能提交新的事实审核", 409)
    if product.facts_revision != payload.expected_revision:
        raise AppError("REVISION_CONFLICT", "事实工作区已被其他请求修改", 409)
    if not product.facts_body_markdown.strip():
        raise AppError("VALIDATION_ERROR", "产品事实 Markdown 不能为空", 422)
    if (
        db.scalar(
            select(FactVersion.id).where(
                FactVersion.product_id == product.id,
                FactVersion.status == "PENDING_REVIEW",
            )
        )
        is not None
    ):
        raise AppError("FACT_REVIEW_PENDING", "该产品已有待审核事实版本", 409)
    next_version = (
        int(
            db.scalar(
                select(func.coalesce(func.max(FactVersion.version), 0)).where(
                    FactVersion.product_id == product.id
                )
            )
            or 0
        )
        + 1
    )
    version = FactVersion(
        product_id=product.id,
        version=next_version,
        body_markdown=product.facts_body_markdown,
        classification=product.facts_classification,
        source_reference=product.facts_source_reference,
        verified_at=product.facts_verified_at,
        applicable_region=product.facts_applicable_region,
        content_restrictions=product.facts_content_restrictions,
        approved_claims_summary=product.facts_approved_claims_summary,
        change_summary=payload.change_summary,
        status="PENDING_REVIEW",
        created_by=actor.id,
    )
    try:
        db.add(version)
        db.flush()
        db.add(
            FactReviewRecord(
                fact_version_id=version.id,
                action="submit-review",
                comment=payload.change_summary,
                actor_id=actor.id,
            )
        )
        db.commit()
    except IntegrityError as error:
        # IntegrityError 会使事务进入 failed 状态；先恢复整个 command 的 root transaction。
        db.rollback()
        if _is_fact_review_pending_integrity_error(error):
            raise AppError("FACT_REVIEW_PENDING", "该产品已有待审核事实版本", 409) from error
        raise
    return version


def start_fact_revision_context(*, db: Session, product_id: uuid.UUID) -> ProductFactsDraft:
    """取得现有事实修订入口；保持唯一工作区与批准历史原样。"""
    product = db.scalar(
        select(Product)
        .where(Product.id == product_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if product is None:
        raise not_found("产品")
    if product.status != "ACTIVE":
        raise AppError("INVALID_STATE_TRANSITION", "已停用产品不能开始事实修订", 409)
    return product_facts_draft_out(db, product, now=db_utc_now(db))
