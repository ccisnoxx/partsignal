"""GEO 核心问题队列版本记录、历史时点还原与口径漂移检测。"""

from __future__ import annotations

from datetime import UTC, datetime
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.models.geo_catalog import GeoSubject
from app.models.geo_monitoring_plans import (
    GeoMonitoringPlan,
    GeoMonitoringPlanPrompt,
    GeoMonitoringPlanRevision,
    GeoMonitoringPlanSubject,
)
from app.models.geo_prompt_variants import GeoPromptVariant


def _utc(value: datetime) -> datetime:
    return value.astimezone(UTC) if value.tzinfo is not None else value.replace(tzinfo=UTC)


def record_plan_cohort_revision(
    db: Session,
    plan: GeoMonitoringPlan,
    *,
    deleted: bool = False,
) -> None:
    """在计划配置/状态变更同一事务内追加不可变队列版本快照。"""
    now = db.scalar(select(func.now()))
    effective_from = _utc(now) if isinstance(now, datetime) else datetime.now(UTC)
    if deleted:
        product_ids: list[UUID] = []
        natural_prompt_ids: list[UUID] = []
        status = "DELETED"
        plan_revision = plan.revision + 1
    else:
        product_ids = sorted(
            {
                pid
                for pid in db.scalars(
                    select(GeoSubject.product_id)
                    .join(
                        GeoMonitoringPlanSubject,
                        GeoMonitoringPlanSubject.subject_id == GeoSubject.id,
                    )
                    .where(
                        GeoMonitoringPlanSubject.plan_id == plan.id,
                        GeoSubject.subject_type == "OWN_PRODUCT",
                        GeoSubject.product_id.is_not(None),
                    )
                )
                if pid is not None
            },
            key=str,
        )
        natural_prompt_ids = sorted(
            set(
                db.scalars(
                    select(GeoMonitoringPlanPrompt.prompt_variant_id)
                    .join(
                        GeoPromptVariant,
                        GeoPromptVariant.id == GeoMonitoringPlanPrompt.prompt_variant_id,
                    )
                    .where(
                        GeoMonitoringPlanPrompt.plan_id == plan.id,
                        GeoPromptVariant.prompt_category == "NATURAL_DEMAND",
                    )
                )
            ),
            key=str,
        )
        status = plan.status
        plan_revision = plan.revision

    db.add(
        GeoMonitoringPlanRevision(
            plan_id=plan.id,
            plan_revision=plan_revision,
            name=plan.name,
            plan_role=plan.plan_role,
            status=status,
            product_ids=product_ids,
            natural_prompt_variant_ids=natural_prompt_ids,
            effective_from=effective_from,
        )
    )


def _load_live_core_cohort(
    db: Session, *, product_id: UUID | None = None
) -> tuple[list[dict[str, object]], set[UUID]]:
    plan_query = select(
        GeoMonitoringPlan.id,
        GeoMonitoringPlan.name,
        GeoMonitoringPlan.revision,
    ).where(
        GeoMonitoringPlan.plan_role == "CORE_BASELINE",
        GeoMonitoringPlan.status == "ACTIVE",
    )
    if product_id is not None:
        plan_query = (
            plan_query.join(
                GeoMonitoringPlanSubject,
                GeoMonitoringPlanSubject.plan_id == GeoMonitoringPlan.id,
            )
            .join(GeoSubject, GeoSubject.id == GeoMonitoringPlanSubject.subject_id)
            .where(
                GeoSubject.subject_type == "OWN_PRODUCT",
                GeoSubject.product_id == product_id,
            )
            .distinct()
        )
    core_plans = list(db.execute(plan_query.order_by(GeoMonitoringPlan.id.asc())).all())
    plan_ids = [pid for pid, _name, _rev in core_plans]
    core_prompt_ids: set[UUID] = set()
    if plan_ids:
        core_prompt_ids = set(
            db.scalars(
                select(GeoMonitoringPlanPrompt.prompt_variant_id)
                .join(
                    GeoPromptVariant,
                    GeoPromptVariant.id == GeoMonitoringPlanPrompt.prompt_variant_id,
                )
                .where(
                    GeoMonitoringPlanPrompt.plan_id.in_(plan_ids),
                    GeoPromptVariant.prompt_category == "NATURAL_DEMAND",
                )
            )
        )
    plans_payload: list[dict[str, object]] = [
        {"id": str(pid), "name": name, "revision": rev} for pid, name, rev in core_plans
    ]
    return plans_payload, core_prompt_ids


def load_core_cohort_snapshot(
    db: Session,
    *,
    product_id: UUID | None = None,
    as_of: datetime | None = None,
) -> tuple[list[dict[str, object]], set[UUID]]:
    """读取当前或指定历史时点生效的 ACTIVE CORE_BASELINE 计划与自然需求核心问题集合。"""
    if as_of is None:
        return _load_live_core_cohort(db, product_id=product_id)

    has_history = db.scalar(select(GeoMonitoringPlanRevision.id).limit(1)) is not None
    if not has_history:
        return _load_live_core_cohort(db, product_id=product_id)

    latest_at_as_of = (
        select(GeoMonitoringPlanRevision)
        .distinct(GeoMonitoringPlanRevision.plan_id)
        .where(GeoMonitoringPlanRevision.effective_from <= _utc(as_of))
        .order_by(
            GeoMonitoringPlanRevision.plan_id.asc(),
            GeoMonitoringPlanRevision.effective_from.desc(),
            GeoMonitoringPlanRevision.plan_revision.desc(),
            GeoMonitoringPlanRevision.id.desc(),
        )
    )
    revisions = list(db.scalars(latest_at_as_of))
    plans_payload: list[dict[str, object]] = []
    core_prompt_ids: set[UUID] = set()
    for rev in revisions:
        if rev.plan_role != "CORE_BASELINE" or rev.status != "ACTIVE":
            continue
        if product_id is not None and product_id not in (rev.product_ids or ()):
            continue
        plans_payload.append(
            {
                "id": str(rev.plan_id),
                "name": rev.name,
                "revision": rev.plan_revision,
                "effective_from": _utc(rev.effective_from).isoformat(),
            }
        )
        core_prompt_ids.update(rev.natural_prompt_variant_ids or ())
    return plans_payload, core_prompt_ids


def core_cohort_drift_warnings(
    db: Session,
    *,
    period_from: datetime,
    period_to: datetime,
    as_of: datetime,
    product_id: UUID | None,
    resolved_prompt_ids: set[UUID],
) -> list[str]:
    """检测历史窗口与当前队列差异及区间中途核心队列变更，输出显式可比性警告。"""
    has_history = db.scalar(select(GeoMonitoringPlanRevision.id).limit(1)) is not None
    if not has_history:
        return []

    warnings: list[str] = []
    cohort_as_of = min(_utc(period_to), _utc(as_of))
    if _utc(period_to) < _utc(as_of):
        _live_plans, live_prompt_ids = _load_live_core_cohort(db, product_id=product_id)
        if resolved_prompt_ids != live_prompt_ids and (resolved_prompt_ids or live_prompt_ids):
            warnings.append(
                f"当前历史区间按期末有效核心问题队列统计（历史 {len(resolved_prompt_ids)} 题，"
                f"当前最新 {len(live_prompt_ids)} 题），避免后续题库变更改写历史覆盖率。"
            )

    in_window_revisions = list(
        db.scalars(
            select(GeoMonitoringPlanRevision).where(
                GeoMonitoringPlanRevision.effective_from > _utc(period_from),
                GeoMonitoringPlanRevision.effective_from < cohort_as_of,
                GeoMonitoringPlanRevision.plan_role == "CORE_BASELINE",
            )
        )
    )
    if product_id is not None:
        in_window_revisions = [
            rev for rev in in_window_revisions if product_id in (rev.product_ids or ())
        ]
    if in_window_revisions:
        warnings.append(
            "统计区间内核心问题队列曾发生变更，已按期末有效口径统计；如需严格固定口径请参考冻结周/月报快照。"
        )
    return warnings
