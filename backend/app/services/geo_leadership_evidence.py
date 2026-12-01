"""Slice 1D：领导看板筛选选项、窗口事实加载与统一证据下钻服务。"""

from __future__ import annotations

from collections import defaultdict
from datetime import datetime
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.orm import Session
from sqlalchemy.sql.elements import ColumnElement

from app.models.articles import Article, ArticlePublication
from app.models.geo_analysis import (
    GeoAnalysisRevision,
    GeoEntityMention,
    GeoRecommendation,
    GeoRunReview,
)
from app.models.geo_answers import GeoAnswerCitation, GeoAnswerSnapshot
from app.models.geo_citation_links import GeoCitationPublicationLink
from app.models.geo_manual_collection import GeoManualSubmission
from app.models.geo_monitoring_plans import GeoMonitoringPlan
from app.models.geo_prompt_variants import GeoPromptVariant
from app.models.geo_runs import GeoObservationRun
from app.models.geo_surfaces import GeoEngineSurface
from app.models.identity import User
from app.models.product_facts import Product
from app.schemas.geo_leadership_dashboard import (
    GeoDashboardFilterOption,
    GeoLeadershipEvidenceItem,
    GeoLeadershipEvidenceList,
    GeoLeadershipFilterOptionsOut,
)
from app.schemas.geo_prompt_variants import GeoPromptCategory
from app.schemas.geo_runs import GeoRunEntryKind, GeoRunStatus
from app.services.geo_citation_matching import list_run_citation_links
from app.services.geo_leadership_calc import (
    EffectiveRunFacts,
    apply_review_overrides,
    resolve_effective_run_status,
)


def get_leadership_filter_options(db: Session) -> GeoLeadershipFilterOptionsOut:
    products = [
        GeoDashboardFilterOption(id=pid, label=f"{brand} {part}", meta=cat)
        for pid, brand, part, cat in db.execute(
            select(Product.id, Product.brand, Product.part_number, Product.category)
            .where(Product.status == "ACTIVE")
            .order_by(Product.brand.asc(), Product.part_number.asc())
        ).all()
    ]
    platforms = [
        GeoDashboardFilterOption(id=sid, label=name, meta=kind)
        for sid, name, kind in db.execute(
            select(
                GeoEngineSurface.id,
                GeoEngineSurface.name,
                GeoEngineSurface.surface_kind,
            )
            .where(GeoEngineSurface.is_active.is_(True))
            .order_by(GeoEngineSurface.name.asc())
        ).all()
    ]
    core_plans = [
        GeoDashboardFilterOption(id=pid, label=name, meta=role)
        for pid, name, role in db.execute(
            select(
                GeoMonitoringPlan.id,
                GeoMonitoringPlan.name,
                GeoMonitoringPlan.plan_role,
            )
            .where(GeoMonitoringPlan.status == "ACTIVE")
            .order_by(GeoMonitoringPlan.plan_role.asc(), GeoMonitoringPlan.name.asc())
        ).all()
    ]
    return GeoLeadershipFilterOptionsOut(
        products=products, platforms=platforms, core_plans=core_plans
    )


def load_window_facts(
    db: Session,
    *,
    period_from: datetime,
    period_to: datetime,
    surface_id: UUID | None,
    collection_mode: str | None,
) -> list[EffectiveRunFacts]:
    effective_col = func.coalesce(GeoObservationRun.collected_at, GeoObservationRun.created_at)
    query = (
        select(
            GeoObservationRun,
            GeoPromptVariant.prompt_category,
            GeoPromptVariant.priority,
            GeoAnswerSnapshot.id,
            GeoAnswerSnapshot.query_modified,
            GeoAnswerSnapshot.citation_observation,
        )
        .join(GeoPromptVariant, GeoPromptVariant.id == GeoObservationRun.prompt_variant_id)
        .outerjoin(GeoAnswerSnapshot, GeoAnswerSnapshot.run_id == GeoObservationRun.id)
        .where(effective_col >= period_from, effective_col < period_to)
        .order_by(effective_col.desc(), GeoObservationRun.id.desc())
    )
    if surface_id is not None:
        query = query.where(
            GeoObservationRun.input_snapshot["profile"]["surface"]["id"].astext == str(surface_id)
        )
    if collection_mode is not None:
        query = query.where(
            GeoObservationRun.input_snapshot["profile"]["collection_mode"].astext
            == collection_mode
        )
    rows = db.execute(query).all()
    if not rows:
        return []

    run_ids = [r[0].id for r in rows]
    analysis_ids = [
        r[0].current_analysis_revision_id
        for r in rows
        if r[0].current_analysis_revision_id is not None
    ]
    answer_ids = [r[3] for r in rows if r[3] is not None]

    analysis_meta: dict[UUID, tuple[str, list[str]]] = {}
    mentions_by_analysis: dict[UUID, set[UUID]] = defaultdict(set)
    recs_by_analysis: dict[UUID, dict[UUID, str]] = defaultdict(dict)
    latest_reviews: dict[tuple[UUID, UUID], tuple[UUID, dict[str, object] | None]] = {}
    if analysis_ids:
        for aid, astatus, reasons in db.execute(
            select(
                GeoAnalysisRevision.id,
                GeoAnalysisRevision.status,
                GeoAnalysisRevision.review_required_reasons,
            ).where(GeoAnalysisRevision.id.in_(analysis_ids))
        ).all():
            analysis_meta[aid] = (
                str(astatus),
                [str(item) for item in (reasons or [])],
            )
        for aid, sid in db.execute(
            select(GeoEntityMention.analysis_revision_id, GeoEntityMention.subject_id).where(
                GeoEntityMention.analysis_revision_id.in_(analysis_ids)
            )
        ).all():
            mentions_by_analysis[aid].add(sid)
        for aid, sid, rkind in db.execute(
            select(
                GeoRecommendation.analysis_revision_id,
                GeoRecommendation.subject_id,
                GeoRecommendation.recommendation,
            ).where(GeoRecommendation.analysis_revision_id.in_(analysis_ids))
        ).all():
            recs_by_analysis[aid][sid] = str(rkind)
        # 严格按 (run_id, analysis_revision_id) 绑定复核，绝不把旧分析版本的人工决定套用到新分析。
        for rev_id, rid, aid, corr in db.execute(
            select(
                GeoRunReview.id,
                GeoRunReview.run_id,
                GeoRunReview.analysis_revision_id,
                GeoRunReview.correction_payload,
            )
            .where(
                GeoRunReview.run_id.in_(run_ids),
                GeoRunReview.analysis_revision_id.in_(analysis_ids),
            )
            .order_by(GeoRunReview.created_at.desc(), GeoRunReview.id.desc())
        ).all():
            key = (rid, aid)
            if key not in latest_reviews:
                latest_reviews[key] = (rev_id, corr)

    eff_links_by_answer: dict[UUID, set[UUID]] = defaultdict(set)
    cand_answers: set[UUID] = set()
    all_linked_pub_ids: set[UUID] = set()
    if answer_ids:
        for aid, pub_id, lstatus in db.execute(
            select(
                GeoAnswerCitation.answer_snapshot_id,
                GeoCitationPublicationLink.article_publication_id,
                GeoCitationPublicationLink.link_status,
            )
            .join(
                GeoCitationPublicationLink,
                GeoCitationPublicationLink.citation_id == GeoAnswerCitation.id,
            )
            .where(GeoAnswerCitation.answer_snapshot_id.in_(answer_ids))
        ).all():
            if lstatus in {"AUTO_EXACT", "CONFIRMED"}:
                eff_links_by_answer[aid].add(pub_id)
                all_linked_pub_ids.add(pub_id)
            elif lstatus == "CANDIDATE":
                cand_answers.add(aid)

    pub_product_map: dict[UUID, UUID] = {}
    if all_linked_pub_ids:
        for pub_id, art_product_id in db.execute(
            select(ArticlePublication.id, Article.product_id)
            .join(Article, Article.id == ArticlePublication.article_id)
            .where(ArticlePublication.id.in_(all_linked_pub_ids))
        ).all():
            pub_product_map[pub_id] = art_product_id

    facts: list[EffectiveRunFacts] = []
    for run, pcat, pprio, ans_id, qmod, cit_obs in rows:
        snap = run.input_snapshot
        profile_snap = snap["profile"]
        surface_snap = profile_snap["surface"]
        aid = run.current_analysis_revision_id
        current_review = latest_reviews.get((run.id, aid)) if aid is not None else None
        current_review_id = current_review[0] if current_review is not None else None
        current_corr = current_review[1] if current_review is not None else None
        meta = analysis_meta.get(aid) if aid is not None else None
        effective_status, review_required = resolve_effective_run_status(
            run.status,
            current_analysis_status=meta[0] if meta is not None else None,
            review_required_reasons=meta[1] if meta is not None else (),
            has_current_review=current_review_id is not None,
        )
        outcome = apply_review_overrides(
            subjects_snapshot=list(snap.get("subjects", [])),
            machine_mentioned_subject_ids=(
                mentions_by_analysis.get(aid, set()) if aid is not None else set()
            ),
            machine_recommendations=(
                recs_by_analysis.get(aid, {}) if aid is not None else {}
            ),
            correction_payload=current_corr,
        )
        cit_status = (
            str(cit_obs.get("status"))
            if isinstance(cit_obs, dict) and cit_obs.get("status")
            else None
        )
        linked_pubs = frozenset(eff_links_by_answer.get(ans_id, set())) if ans_id else frozenset()
        linked_pub_products = frozenset(
            pub_product_map[pid] for pid in linked_pubs if pid in pub_product_map
        )
        facts.append(
            EffectiveRunFacts(
                run_id=run.id,
                effective_at=run.collected_at or run.created_at,
                status=effective_status,
                raw_status=run.status,
                current_analysis_revision_id=aid,
                current_review_id=current_review_id,
                review_required=review_required,
                entry_kind=run.entry_kind,
                is_backfill=run.is_backfill,
                prompt_variant_id=run.prompt_variant_id,
                prompt_text=str(snap["prompt"]["prompt_text"]),
                prompt_category=str(pcat),
                prompt_priority=str(pprio),
                surface_id=UUID(str(surface_snap["id"])),
                platform_name=str(surface_snap["name"]),
                collection_mode=str(profile_snap["collection_mode"]),
                query_modified=bool(qmod),
                citation_observation_status=cit_status,
                mentioned_brand=outcome.mentioned_brand,
                mentioned_any_product=outcome.mentioned_any_product,
                mentioned_product_ids=outcome.mentioned_product_ids,
                monitored_product_ids=outcome.monitored_product_ids,
                recommended_any_own=outcome.recommended_any_own,
                recommendation_unknown=outcome.recommendation_unknown,
                recommended_product_ids=outcome.recommended_product_ids,
                recommendation_unknown_product_ids=outcome.recommendation_unknown_product_ids,
                effective_linked_pub_ids=linked_pubs,
                linked_publication_product_ids=linked_pub_products,
                has_pending_candidate_links=ans_id in cand_answers if ans_id else False,
            )
        )
    return facts


def list_leadership_evidence(
    db: Session,
    *,
    run_ids: list[UUID] | None = None,
    prompt_variant_id: UUID | None = None,
    surface_id: UUID | None = None,
    article_publication_id: UUID | None = None,
    period_from: datetime | None = None,
    period_to: datetime | None = None,
    limit: int = 50,
) -> GeoLeadershipEvidenceList:
    """统一下钻证据明细：原问题、改问标记、完整回答、截图、引用归因、采集与登记时间及记录人。"""
    effective_col = func.coalesce(GeoObservationRun.collected_at, GeoObservationRun.created_at)
    filters: list[ColumnElement[bool]] = []
    if run_ids:
        filters.append(GeoObservationRun.id.in_(run_ids[:100]))
    if prompt_variant_id is not None:
        filters.append(GeoObservationRun.prompt_variant_id == prompt_variant_id)
    if surface_id is not None:
        filters.append(
            GeoObservationRun.input_snapshot["profile"]["surface"]["id"].astext == str(surface_id)
        )
    if article_publication_id is not None:
        linked_run_ids = (
            select(GeoAnswerSnapshot.run_id)
            .join(GeoAnswerCitation, GeoAnswerCitation.answer_snapshot_id == GeoAnswerSnapshot.id)
            .join(
                GeoCitationPublicationLink,
                GeoCitationPublicationLink.citation_id == GeoAnswerCitation.id,
            )
            .where(
                GeoCitationPublicationLink.article_publication_id == article_publication_id,
                GeoCitationPublicationLink.link_status.in_(["AUTO_EXACT", "CONFIRMED"]),
            )
        )
        filters.append(GeoObservationRun.id.in_(linked_run_ids))
    if period_from is not None:
        filters.append(effective_col >= period_from)
    if period_to is not None:
        filters.append(effective_col < period_to)

    count_query = (
        select(func.count(GeoObservationRun.id))
        .select_from(GeoObservationRun)
        .join(GeoPromptVariant, GeoPromptVariant.id == GeoObservationRun.prompt_variant_id)
    )
    if filters:
        count_query = count_query.where(*filters)
    total = int(db.scalar(count_query) or 0)
    if total == 0:
        return GeoLeadershipEvidenceList(items=[], total=0)

    query = (
        select(
            GeoObservationRun,
            GeoPromptVariant.prompt_category,
            GeoAnswerSnapshot,
            User.display_name,
        )
        .join(GeoPromptVariant, GeoPromptVariant.id == GeoObservationRun.prompt_variant_id)
        .outerjoin(GeoAnswerSnapshot, GeoAnswerSnapshot.run_id == GeoObservationRun.id)
        .outerjoin(GeoManualSubmission, GeoManualSubmission.run_id == GeoObservationRun.id)
        .outerjoin(User, User.id == GeoManualSubmission.submitted_by)
        .order_by(effective_col.desc(), GeoObservationRun.id.desc())
    )
    if filters:
        query = query.where(*filters)

    rows = db.execute(query.limit(limit)).all()
    items: list[GeoLeadershipEvidenceItem] = []
    for run, pcat, ans, recorder_name in rows:
        snap = run.input_snapshot
        links = list_run_citation_links(db, run.id) if ans is not None else []
        aid = run.current_analysis_revision_id
        analysis_row = (
            db.execute(
                select(
                    GeoAnalysisRevision.status,
                    GeoAnalysisRevision.review_required_reasons,
                ).where(GeoAnalysisRevision.id == aid)
            ).one_or_none()
            if aid is not None
            else None
        )
        machine_mentions = (
            set(
                db.scalars(
                    select(GeoEntityMention.subject_id).where(
                        GeoEntityMention.analysis_revision_id == aid
                    )
                )
            )
            if aid is not None
            else set()
        )
        machine_recs = (
            {
                sid: str(rk)
                for sid, rk in db.execute(
                    select(GeoRecommendation.subject_id, GeoRecommendation.recommendation).where(
                        GeoRecommendation.analysis_revision_id == aid
                    )
                ).all()
            }
            if aid is not None
            else {}
        )
        review_row = (
            db.execute(
                select(GeoRunReview.id, GeoRunReview.correction_payload)
                .where(
                    GeoRunReview.run_id == run.id,
                    GeoRunReview.analysis_revision_id == aid,
                )
                .order_by(GeoRunReview.created_at.desc(), GeoRunReview.id.desc())
                .limit(1)
            ).one_or_none()
            if aid is not None
            else None
        )
        effective_status, _ = resolve_effective_run_status(
            run.status,
            current_analysis_status=str(analysis_row[0]) if analysis_row is not None else None,
            review_required_reasons=[str(item) for item in (analysis_row[1] or [])]
            if analysis_row is not None
            else (),
            has_current_review=review_row is not None,
        )
        outcome = apply_review_overrides(
            subjects_snapshot=list(snap.get("subjects", [])),
            machine_mentioned_subject_ids=machine_mentions,
            machine_recommendations=machine_recs,
            correction_payload=review_row[1] if review_row is not None else None,
        )
        cit_status = (
            str(ans.citation_observation.get("status"))
            if ans is not None and isinstance(ans.citation_observation, dict)
            else None
        )
        items.append(
            GeoLeadershipEvidenceItem(
                run_id=run.id,
                effective_at=run.collected_at or run.created_at,
                collected_at=run.collected_at,
                registered_at=run.created_at,
                status=GeoRunStatus(effective_status),
                entry_kind=GeoRunEntryKind(run.entry_kind),
                is_backfill=run.is_backfill,
                backfill_source=run.backfill_source,
                platform_name=str(snap["profile"]["surface"]["name"]),
                collection_mode=str(snap["profile"]["collection_mode"]),
                prompt_category=GeoPromptCategory(pcat),
                prompt_text=str(snap["prompt"]["prompt_text"]),
                actual_prompt_text=ans.actual_prompt_text if ans else None,
                query_modified=bool(ans.query_modified) if ans else False,
                answer_text=ans.answer_text if ans else None,
                screenshot_file_id=ans.screenshot_file_id if ans else None,
                web_search_observed=ans.web_search_observed if ans else None,
                citation_observation_status=cit_status,
                recorder_name=recorder_name,
                mentioned_brand=outcome.mentioned_brand,
                mentioned_product=outcome.mentioned_any_product,
                recommended=None if outcome.recommendation_unknown else outcome.recommended_any_own,
                citation_links=links,
                error_code=run.error_code,
                error_summary=run.error_summary,
            )
        )
    return GeoLeadershipEvidenceList(items=items, total=total)
