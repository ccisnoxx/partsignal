"""P0/P1 单元测试：看板上海时区自然日/跨周分桶、快照周期校验与人工确认默认值。"""

from __future__ import annotations

from datetime import UTC, date, datetime
from uuid import uuid4

import pytest
from pydantic import ValidationError

from app.errors import AppError
from app.schemas.geo_daily_checklist import (
    GeoDirectManualObservationCreate,
    GeoManualInlineReview,
)
from app.schemas.geo_leadership_dashboard import GeoReportSnapshotCreateRequest
from app.services.geo_direct_observation import (
    _direct_creation_hash,
    _direct_identity_hash,
)
from app.services.geo_leadership_calc import (
    EffectiveRunFacts,
    build_trend_series,
    enumerate_buckets,
    resolve_period_bounds,
)


def _sample_run(effective_at: datetime, *, mentioned_brand: bool = True) -> EffectiveRunFacts:
    return EffectiveRunFacts(
        run_id=uuid4(),
        effective_at=effective_at,
        status="COMPLETED",
        entry_kind="PLAN_STANDARD",
        is_backfill=False,
        prompt_variant_id=uuid4(),
        prompt_text="工业控制低功耗运放选型",
        prompt_category="NATURAL_DEMAND",
        prompt_priority="CORE",
        surface_id=uuid4(),
        platform_name="豆包",
        collection_mode="MANUAL",
        query_modified=False,
        citation_observation_status="NONE",
        mentioned_brand=mentioned_brand,
        mentioned_any_product=False,
        mentioned_product_ids=frozenset(),
        recommended_any_own=False,
        recommendation_unknown=False,
        effective_linked_pub_ids=frozenset(),
        has_pending_candidate_links=False,
    )


def test_resolve_period_bounds_shanghai_single_day_half_open() -> None:
    start_utc, end_utc, prev_start_utc = resolve_period_bounds(
        period_from_date=date(2026, 11, 29),
        period_to_date=date(2026, 11, 29),
        tz_name="Asia/Shanghai",
    )
    # 北京时间 2026-11-29 00:00 = UTC 2026-11-28 16:00
    assert start_utc == datetime(2026, 11, 28, 16, 0, 0, tzinfo=UTC)
    # 左闭右开：次日零点 2026-11-30 00:00 CST = UTC 2026-11-29 16:00
    assert end_utc == datetime(2026, 11, 29, 16, 0, 0, tzinfo=UTC)
    assert prev_start_utc == datetime(2026, 11, 27, 16, 0, 0, tzinfo=UTC)

    buckets = enumerate_buckets(start_utc, end_utc, "DAY", "Asia/Shanghai")
    assert buckets == [("2026-11-29", "11-29")]


def test_shanghai_midnight_and_week_boundary_bucketing() -> None:
    # 2026-11-29 是周日（2026-W48），2026-11-30 是周一（2026-W49）
    start_utc, end_utc, _ = resolve_period_bounds(
        period_from_date=date(2026, 11, 29),
        period_to_date=date(2026, 11, 30),
        tz_name="Asia/Shanghai",
    )
    # 北京时间 2026-11-29 00:30:00+08:00 -> UTC 2026-11-28 16:30:00Z
    sun_early = datetime(2026, 11, 28, 16, 30, 0, tzinfo=UTC)
    # 北京时间 2026-11-29 23:59:59.999000+08:00 -> UTC 2026-11-29 15:59:59.999000Z
    sun_last_ms = datetime(2026, 11, 29, 15, 59, 59, 999000, tzinfo=UTC)
    # 北京时间 2026-11-30 00:30:00+08:00 -> UTC 2026-11-29 16:30:00Z
    mon_early = datetime(2026, 11, 29, 16, 30, 0, tzinfo=UTC)

    assert start_utc <= sun_early < end_utc
    assert start_utc <= sun_last_ms < end_utc
    assert start_utc <= mon_early < end_utc

    runs = [
        _sample_run(sun_early, mentioned_brand=True),
        _sample_run(sun_last_ms, mentioned_brand=False),
        _sample_run(mon_early, mentioned_brand=True),
    ]

    daily = build_trend_series(
        period_from=start_utc,
        period_to=end_utc,
        granularity="DAY",
        tz_name="Asia/Shanghai",
        core_completed_runs=runs,
        product_id=None,
    )
    assert [b.bucket_key for b in daily] == ["2026-11-29", "2026-11-30"]
    assert daily[0].mention_denominator == 2
    assert daily[0].mention_numerator == 1
    assert daily[1].mention_denominator == 1
    assert daily[1].mention_numerator == 1

    weekly = build_trend_series(
        period_from=start_utc,
        period_to=end_utc,
        granularity="WEEK",
        tz_name="Asia/Shanghai",
        core_completed_runs=runs,
        product_id=None,
    )
    assert [b.bucket_key for b in weekly] == ["2026-W48", "2026-W49"]
    assert weekly[0].mention_denominator == 2
    assert weekly[1].mention_denominator == 1


def test_resolve_period_bounds_rejects_invalid_inputs() -> None:
    with pytest.raises(AppError) as invalid_tz:
        resolve_period_bounds(
            period_from_date=date(2026, 11, 29),
            period_to_date=date(2026, 11, 29),
            tz_name="Invalid/Timezone",
        )
    assert invalid_tz.value.status_code == 422

    with pytest.raises(AppError) as mixed:
        resolve_period_bounds(
            period_from=datetime(2026, 11, 29, tzinfo=UTC),
            period_from_date=date(2026, 11, 29),
            period_to_date=date(2026, 11, 29),
        )
    assert mixed.value.status_code == 422

    with pytest.raises(AppError) as partial:
        resolve_period_bounds(period_from_date=date(2026, 11, 29))
    assert partial.value.status_code == 422


def test_inline_review_defaults_to_unconfirmed_and_snapshot_validates_dates() -> None:
    review = GeoManualInlineReview()
    assert review.confirm_all is False

    req = GeoReportSnapshotCreateRequest(
        title="2026 第48周 GEO 周报",
        period_from_date=date(2026, 11, 23),
        period_to_date=date(2026, 11, 29),
        timezone="Asia/Shanghai",
    )
    assert req.period_from_date == date(2026, 11, 23)
    assert req.timezone == "Asia/Shanghai"

    with pytest.raises(ValidationError):
        GeoReportSnapshotCreateRequest(
            title="非法混用",
            period_from=datetime(2026, 11, 23, tzinfo=UTC),
            period_to=datetime(2026, 11, 29, tzinfo=UTC),
            period_from_date=date(2026, 11, 23),
            period_to_date=date(2026, 11, 29),
        )


def test_direct_observation_idempotency_hashing() -> None:
    actor_id = uuid4()
    h1 = _direct_identity_hash(actor_id, "direct-key-abc123")
    h2 = _direct_identity_hash(actor_id, "direct-key-abc123")
    h3 = _direct_identity_hash(uuid4(), "direct-key-abc123")
    assert h1 == h2 and len(h1) == 64
    assert h1 != h3

    with pytest.raises(AppError) as bad_key:
        _direct_identity_hash(actor_id, "contains space")
    assert bad_key.value.status_code == 422

    prompt_id = uuid4()
    profile_id = uuid4()
    p1 = GeoDirectManualObservationCreate(
        entry_kind="BACKFILL",
        prompt_variant_id=prompt_id,
        collection_profile_id=profile_id,
        backfill_source="企微历史记录",
    )
    p2 = GeoDirectManualObservationCreate(
        entry_kind="BACKFILL",
        prompt_variant_id=prompt_id,
        collection_profile_id=profile_id,
        backfill_source="企微历史记录",
        answer_text="第二次补齐回答正文不应改变创建元数据哈希",
    )
    p3 = GeoDirectManualObservationCreate(
        entry_kind="EXPLORATORY",
        prompt_variant_id=prompt_id,
        collection_profile_id=profile_id,
    )
    assert _direct_creation_hash(p1, backfill_source="企微历史记录") == _direct_creation_hash(
        p2, backfill_source="企微历史记录"
    )
    assert _direct_creation_hash(p1, backfill_source="企微历史记录") != _direct_creation_hash(
        p3, backfill_source=None
    )
