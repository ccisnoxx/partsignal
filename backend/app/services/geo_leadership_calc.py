"""Slice 1D：领导效果看板纯统计与分桶计算模块（零数据库 I/O）。"""

from __future__ import annotations

from collections import defaultdict
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import UTC, date, datetime, time, timedelta
from typing import Any, Literal
from uuid import UUID
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from app.errors import AppError
from app.schemas.geo_leadership_dashboard import (
    GeoDiffCiOut,
    GeoRateCiOut,
    GeoRateMetricOut,
    GeoTrendBucketOut,
)
from app.services.geo_statistics import newcombe_wilson_diff_ci, wilson_confidence_interval


def validate_timezone(tz_name: str) -> ZoneInfo:
    """校验 IANA 时区名称；非法时区返回 422 而非内部错误。"""
    try:
        return ZoneInfo(tz_name)
    except (ZoneInfoNotFoundError, ValueError, KeyError) as error:
        raise AppError("VALIDATION_ERROR", f"不支持的时区标识：{tz_name}", 422) from error


def _to_utc(value: datetime) -> datetime:
    if value.tzinfo is None:
        return value.replace(tzinfo=UTC)
    return value.astimezone(UTC)


def resolve_period_bounds(
    *,
    period_from: datetime | None = None,
    period_to: datetime | None = None,
    period_from_date: date | None = None,
    period_to_date: date | None = None,
    tz_name: str = "Asia/Shanghai",
    require_explicit: bool = False,
) -> tuple[datetime, datetime, datetime]:
    """按业务时区解析统计区间，返回左闭右开 UTC [start, end) 及等长上期起点 prev_start。"""
    tz = validate_timezone(tz_name)
    has_dates = period_from_date is not None or period_to_date is not None
    has_timestamps = period_from is not None or period_to is not None
    if has_dates and has_timestamps:
        raise AppError("VALIDATION_ERROR", "业务日期参数与精确时间戳参数不能混用", 422)

    if has_dates:
        if period_from_date is None or period_to_date is None:
            raise AppError("VALIDATION_ERROR", "起止业务日期必须同时提供", 422)
        if period_to_date < period_from_date:
            raise AppError("VALIDATION_ERROR", "结束日期不能早于开始日期", 422)
        start_local = datetime.combine(period_from_date, time.min, tzinfo=tz)
        end_local = datetime.combine(period_to_date + timedelta(days=1), time.min, tzinfo=tz)
        day_span = (period_to_date - period_from_date).days + 1
        prev_start_local = datetime.combine(
            period_from_date - timedelta(days=day_span), time.min, tzinfo=tz
        )
        return (
            start_local.astimezone(UTC),
            end_local.astimezone(UTC),
            prev_start_local.astimezone(UTC),
        )

    if has_timestamps:
        if require_explicit and (period_from is None or period_to is None):
            raise AppError("VALIDATION_ERROR", "必须同时提供开始时间与结束时间", 422)
        end_utc = _to_utc(period_to) if period_to is not None else datetime.now(UTC)
        start_utc = (
            _to_utc(period_from) if period_from is not None else (end_utc - timedelta(days=7))
        )
        if end_utc <= start_utc:
            raise AppError("VALIDATION_ERROR", "结束时间必须晚于开始时间", 422)
        return start_utc, end_utc, start_utc - (end_utc - start_utc)

    if require_explicit:
        raise AppError("VALIDATION_ERROR", "必须提供统计起止日期或时间范围", 422)

    today_local = datetime.now(tz).date()
    from_local_date = today_local - timedelta(days=6)
    start_local = datetime.combine(from_local_date, time.min, tzinfo=tz)
    end_local = datetime.combine(today_local + timedelta(days=1), time.min, tzinfo=tz)
    prev_start_local = datetime.combine(from_local_date - timedelta(days=7), time.min, tzinfo=tz)
    return (
        start_local.astimezone(UTC),
        end_local.astimezone(UTC),
        prev_start_local.astimezone(UTC),
    )


@dataclass(frozen=True)
class SubjectOverrideOutcome:
    """应用当前分析版本对应人工复核修正后的对象级监测、提及与推荐事实。"""

    mentioned_brand: bool
    mentioned_any_product: bool
    mentioned_product_ids: frozenset[UUID]
    monitored_product_ids: frozenset[UUID]
    recommended_any_own: bool
    recommendation_unknown: bool
    recommended_product_ids: frozenset[UUID]
    recommendation_unknown_product_ids: frozenset[UUID]


@dataclass(frozen=True)
class EffectiveRunFacts:
    """单次运行按当前分析版本与同版本人工复核修正后的权威业务事实。"""

    run_id: UUID
    effective_at: datetime
    status: str
    entry_kind: str
    is_backfill: bool
    prompt_variant_id: UUID
    prompt_text: str
    prompt_category: str
    prompt_priority: str
    surface_id: UUID
    platform_name: str
    collection_mode: str
    query_modified: bool
    citation_observation_status: str | None
    mentioned_brand: bool
    mentioned_any_product: bool
    mentioned_product_ids: frozenset[UUID]
    recommended_any_own: bool
    recommendation_unknown: bool
    effective_linked_pub_ids: frozenset[UUID]
    has_pending_candidate_links: bool
    raw_status: str = "COMPLETED"
    current_analysis_revision_id: UUID | None = None
    current_review_id: UUID | None = None
    review_required: bool = False
    monitored_product_ids: frozenset[UUID] = frozenset()
    recommended_product_ids: frozenset[UUID] = frozenset()
    recommendation_unknown_product_ids: frozenset[UUID] = frozenset()
    linked_publication_product_ids: frozenset[UUID] = frozenset()


def resolve_effective_run_status(
    raw_status: str,
    *,
    current_analysis_status: str | None,
    review_required_reasons: Sequence[str],
    has_current_review: bool,
) -> tuple[str, bool]:
    """统一裁决看板有效状态：重分析产生未复核原因时不得继续按 COMPLETED 计入指标。"""
    needs_analysis_review = (
        current_analysis_status == "COMPLETED"
        and bool(review_required_reasons)
        and not has_current_review
    )
    if raw_status == "COMPLETED":
        if current_analysis_status != "COMPLETED" or needs_analysis_review:
            return "NEEDS_REVIEW", True
        return "COMPLETED", False
    if raw_status == "NEEDS_REVIEW":
        return "NEEDS_REVIEW", True
    return raw_status, needs_analysis_review


def build_rate_metric(
    numerator: int,
    denominator: int,
    *,
    prev_numerator: int = 0,
    prev_denominator: int = 0,
) -> GeoRateMetricOut:
    """按严格分子分母构建比率卡，保留 95% Wilson 区间与 Newcombe-Wilson 百分点差值区间。"""
    rate = round(numerator / denominator, 6) if denominator > 0 else None
    ci = wilson_confidence_interval(numerator, denominator)
    prev_rate = round(prev_numerator / prev_denominator, 6) if prev_denominator > 0 else None
    delta_pp = (
        round((rate - prev_rate) * 100.0, 2)
        if rate is not None and prev_rate is not None
        else None
    )
    diff_ci = (
        newcombe_wilson_diff_ci(prev_numerator, prev_denominator, numerator, denominator)
        if denominator > 0 and prev_denominator > 0
        else None
    )
    return GeoRateMetricOut(
        numerator=numerator,
        denominator=denominator,
        rate=rate,
        ci_95=(
            GeoRateCiOut(lower=ci.lower, upper=ci.upper, sample_size=ci.sample_size)
            if ci is not None
            else None
        ),
        previous_numerator=prev_numerator,
        previous_denominator=prev_denominator,
        previous_rate=prev_rate,
        delta_pp=delta_pp,
        delta_ci_95=(
            GeoDiffCiOut(
                lower_pp=round(diff_ci.lower * 100.0, 2),
                upper_pp=round(diff_ci.upper * 100.0, 2),
                excludes_zero=diff_ci.excludes_zero,
            )
            if diff_ci is not None
            else None
        ),
    )


def run_applies_to_product(run: EffectiveRunFacts, *, product_id: UUID | None) -> bool:
    """单产品视角仅纳入在冻结监测对象中包含该产品的运行，公司总览纳入全部运行。"""
    if product_id is None:
        return True
    return product_id in run.monitored_product_ids


def run_mentions_target(
    run: EffectiveRunFacts, *, product_id: UUID | None
) -> bool:
    """双视角自然提及判定：公司总览取 OWN_BRAND ∪ OWN_PRODUCT，单产品严格取该产品。"""
    if product_id is not None:
        return product_id in run.mentioned_product_ids
    return run.mentioned_brand or run.mentioned_any_product


def run_cites_target(run: EffectiveRunFacts, *, product_id: UUID | None) -> bool:
    """双视角文章引用命中判定：单产品视角只认归属该产品的已生效发布引用。"""
    if product_id is not None:
        return product_id in run.linked_publication_product_ids
    return bool(run.effective_linked_pub_ids)


def run_citation_judgeable(
    run: EffectiveRunFacts, *, product_id: UUID | None = None
) -> bool:
    """PARTIAL/UNKNOWN 引用不得强行算未引用；仅 COMPLETE/NONE 或已有目标归因可判定。"""
    if run_cites_target(run, product_id=product_id):
        return True
    return run.citation_observation_status in {"COMPLETE", "NONE"}


def run_recommends_target(run: EffectiveRunFacts, *, product_id: UUID | None) -> bool:
    """双视角推荐判定：单产品视角只认该产品被推荐，不把其他自有对象推荐计入。"""
    if product_id is not None:
        return product_id in run.recommended_product_ids
    return run.recommended_any_own


def run_recommendation_unknown(run: EffectiveRunFacts, *, product_id: UUID | None) -> bool:
    """双视角推荐不确定判定：单产品视角只看该产品的推荐状态是否为 UNKNOWN。"""
    if product_id is not None:
        return product_id in run.recommendation_unknown_product_ids
    return run.recommendation_unknown


def bucket_key_and_label(
    dt: datetime, granularity: Literal["DAY", "WEEK"], tz_name: str
) -> tuple[str, str]:
    local_dt = dt.astimezone(validate_timezone(tz_name))
    if granularity == "WEEK":
        iso_year, iso_week, _ = local_dt.isocalendar()
        key = f"{iso_year}-W{iso_week:02d}"
        return key, f"{iso_year} 第{iso_week:02d}周"
    key = local_dt.strftime("%Y-%m-%d")
    return key, local_dt.strftime("%m-%d")


def enumerate_buckets(
    period_from: datetime,
    period_to: datetime,
    granularity: Literal["DAY", "WEEK"],
    tz_name: str,
) -> list[tuple[str, str]]:
    """按自然日或自然周生成连续分桶，无样本桶返回 null，绝不补 0。"""
    tz = validate_timezone(tz_name)
    start_local = period_from.astimezone(tz)
    end_local = period_to.astimezone(tz)
    cur_date = start_local.date()
    seen: set[str] = set()
    ordered: list[tuple[str, str]] = []
    while datetime.combine(cur_date, time.min, tzinfo=tz) < end_local:
        bucket_dt = datetime.combine(cur_date, time.min, tzinfo=tz)
        key, label = bucket_key_and_label(bucket_dt, granularity, tz_name)
        if key not in seen:
            seen.add(key)
            ordered.append((key, label))
        cur_date += timedelta(days=1)
    if not ordered:
        key, label = bucket_key_and_label(period_from.astimezone(UTC), granularity, tz_name)
        ordered.append((key, label))
    return ordered


def build_trend_series(
    *,
    period_from: datetime,
    period_to: datetime,
    granularity: Literal["DAY", "WEEK"],
    tz_name: str,
    core_completed_runs: Sequence[EffectiveRunFacts],
    product_id: UUID | None,
) -> list[GeoTrendBucketOut]:
    buckets = enumerate_buckets(period_from, period_to, granularity, tz_name)
    mention_num: dict[str, int] = defaultdict(int)
    mention_den: dict[str, int] = defaultdict(int)
    cit_num: dict[str, int] = defaultdict(int)
    cit_den: dict[str, int] = defaultdict(int)

    for run in core_completed_runs:
        key, _ = bucket_key_and_label(run.effective_at, granularity, tz_name)
        mention_den[key] += 1
        if run_mentions_target(run, product_id=product_id):
            mention_num[key] += 1
        if run_citation_judgeable(run, product_id=product_id):
            cit_den[key] += 1
            if run_cites_target(run, product_id=product_id):
                cit_num[key] += 1

    series: list[GeoTrendBucketOut] = []
    for key, label in buckets:
        md = mention_den[key]
        mn = mention_num[key]
        cd = cit_den[key]
        cn = cit_num[key]
        series.append(
            GeoTrendBucketOut(
                bucket_key=key,
                label=label,
                mention_numerator=mn,
                mention_denominator=md,
                natural_mention_rate=round(mn / md, 6) if md > 0 else None,
                citation_numerator=cn,
                citation_denominator=cd,
                citation_hit_rate=round(cn / cd, 6) if cd > 0 else None,
            )
        )
    return series


def apply_review_overrides(
    *,
    subjects_snapshot: list[dict[str, Any]],
    machine_mentioned_subject_ids: set[UUID],
    machine_recommendations: dict[UUID, str],
    correction_payload: dict[str, Any] | None,
) -> SubjectOverrideOutcome:
    """将同分析版本最新人工复核修正覆盖到机器结果之上，返回对象级监测、提及与推荐事实。"""
    mentioned_ids = set(machine_mentioned_subject_ids)
    recs = dict(machine_recommendations)
    if correction_payload:
        for m in correction_payload.get("mentions", []):
            sid = UUID(str(m["subject_id"]))
            if int(m.get("mention_count", 0)) > 0:
                mentioned_ids.add(sid)
            else:
                mentioned_ids.discard(sid)
        for r in correction_payload.get("recommendations", []):
            sid = UUID(str(r["subject_id"]))
            recs[sid] = str(r["recommendation"])

    mentioned_brand = False
    mentioned_prod_ids: set[UUID] = set()
    monitored_prod_ids: set[UUID] = set()
    own_subject_ids: set[UUID] = set()
    recommended_prod_ids: set[UUID] = set()
    unknown_prod_ids: set[UUID] = set()
    for sub in subjects_snapshot:
        sid = UUID(str(sub["id"]))
        stype = str(sub["subject_type"])
        if stype in {"OWN_BRAND", "OWN_PRODUCT"}:
            own_subject_ids.add(sid)
        prod_uuid: UUID | None = None
        if stype == "OWN_PRODUCT" and sub.get("product_id"):
            prod_uuid = UUID(str(sub["product_id"]))
            monitored_prod_ids.add(prod_uuid)
            rec_value = recs.get(sid)
            if rec_value == "RECOMMENDED":
                recommended_prod_ids.add(prod_uuid)
            elif rec_value == "UNKNOWN":
                unknown_prod_ids.add(prod_uuid)
        if sid in mentioned_ids:
            if stype == "OWN_BRAND":
                mentioned_brand = True
            elif prod_uuid is not None:
                mentioned_prod_ids.add(prod_uuid)

    unknown_prod_ids -= recommended_prod_ids
    recommended_own = any(recs.get(sid) == "RECOMMENDED" for sid in own_subject_ids)
    rec_unknown = any(recs.get(sid) == "UNKNOWN" for sid in own_subject_ids)
    return SubjectOverrideOutcome(
        mentioned_brand=mentioned_brand,
        mentioned_any_product=bool(mentioned_prod_ids),
        mentioned_product_ids=frozenset(mentioned_prod_ids),
        monitored_product_ids=frozenset(monitored_prod_ids),
        recommended_any_own=recommended_own,
        recommendation_unknown=rec_unknown,
        recommended_product_ids=frozenset(recommended_prod_ids),
        recommendation_unknown_product_ids=frozenset(unknown_prod_ids),
    )
