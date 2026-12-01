"""人工同屏复核决定投影：引用归属确认/排除与主体修正负载构造。"""

from __future__ import annotations

from datetime import datetime
from typing import Literal
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.audit import append_audit
from app.audit_types import AuditEntry, AuditModule, AuditOutcome
from app.models.articles import ArticlePublication
from app.models.geo_analysis import (
    GeoAnalysisRevision,
    GeoEntityMention,
    GeoRecommendation,
    GeoRunReview,
)
from app.models.geo_answers import GeoAnswerCitation, GeoAnswerSnapshot
from app.models.geo_citation_links import GeoCitationPublicationLink
from app.models.geo_manual_collection import GeoManualPhase2Command
from app.models.geo_runs import GeoObservationBatch, GeoObservationRun
from app.models.identity import User
from app.schemas.geo_analysis import (
    GeoMentionCorrection,
    GeoRecommendationCorrection,
    GeoRecommendationKind,
    GeoReviewCorrectionPayload,
    GeoReviewDecision,
)
from app.schemas.geo_daily_checklist import (
    GeoCitationLinkStatus,
    GeoCitationMatchMethod,
    GeoCitationPublicationLinkOut,
    GeoManualInlineReview,
)
from app.schemas.geo_runs import GeoRunStatus
from app.services.geo_citation_matching import (
    _demote_other_effective_links,
    list_run_citation_links,
    materialize_citation_links,
)
from app.services.geo_run_lifecycle import refresh_batch, run_state
from app.services.geo_run_policy import run_transition

type SyncAnalysisDispatch = Literal["SYNC_COMPLETED", "SYNC_NEEDS_REVIEW", "NOT_IMPLEMENTED"]
type SyncAnalysisOutcome = tuple[
    GeoRunStatus,
    UUID | None,
    UUID | None,
    list[GeoCitationPublicationLinkOut],
    SyncAnalysisDispatch,
]


def dispatch_label(status: GeoRunStatus) -> SyncAnalysisDispatch:
    if status == GeoRunStatus.COMPLETED:
        return "SYNC_COMPLETED"
    if status == GeoRunStatus.NEEDS_REVIEW:
        return "SYNC_NEEDS_REVIEW"
    return "NOT_IMPLEMENTED"


def apply_inline_citation_decisions(
    db: Session,
    *,
    answer_snapshot_id: UUID,
    inline_review: GeoManualInlineReview,
    actor_id: UUID,
    now: datetime,
) -> None:
    if not inline_review.citation_decisions:
        return
    cits_by_norm = {
        c.normalized_url: c
        for c in db.scalars(
            select(GeoAnswerCitation).where(
                GeoAnswerCitation.answer_snapshot_id == answer_snapshot_id
            )
        )
    }
    for dec in inline_review.citation_decisions:
        cit = cits_by_norm.get(dec.normalized_url)
        if cit is None:
            continue
        pub = db.get(ArticlePublication, dec.article_publication_id)
        if pub is None:
            continue
        existing = db.scalar(
            select(GeoCitationPublicationLink)
            .where(
                GeoCitationPublicationLink.citation_id == cit.id,
                GeoCitationPublicationLink.article_publication_id == pub.id,
            )
            .with_for_update()
        )
        if dec.action == "CONFIRM":
            _demote_other_effective_links(
                db,
                citation_id=cit.id,
                keep_link_id=existing.id if existing else None,
                actor_id=actor_id,
                now=now,
            )
            if existing is not None:
                if existing.link_status != GeoCitationLinkStatus.CONFIRMED.value:
                    existing.link_status = GeoCitationLinkStatus.CONFIRMED.value
                    existing.confirmed_by = actor_id
                    existing.confirmed_at = now
                    existing.updated_at = now
                    existing.revision += 1
            else:
                db.add(
                    GeoCitationPublicationLink(
                        citation_id=cit.id,
                        article_publication_id=pub.id,
                        match_method=GeoCitationMatchMethod.MANUAL_SELECTED.value,
                        link_status=GeoCitationLinkStatus.CONFIRMED.value,
                        match_reason="人工提交同屏确认引用归属",
                        confirmed_by=actor_id,
                        confirmed_at=now,
                        revision=0,
                        created_at=now,
                        updated_at=now,
                    )
                )
        elif existing is not None and existing.link_status != GeoCitationLinkStatus.REJECTED.value:
            existing.link_status = GeoCitationLinkStatus.REJECTED.value
            existing.confirmed_by = actor_id
            existing.confirmed_at = now
            existing.updated_at = now
            existing.revision += 1
        db.flush()


def build_inline_correction_payload(
    db: Session,
    *,
    analysis: GeoAnalysisRevision,
    inline_review: GeoManualInlineReview,
) -> tuple[GeoReviewCorrectionPayload | None, bool]:
    has_unknown = False
    mention_rows = {
        m.subject_id: m
        for m in db.scalars(
            select(GeoEntityMention).where(GeoEntityMention.analysis_revision_id == analysis.id)
        )
    }
    rec_rows = {
        r.subject_id: r
        for r in db.scalars(
            select(GeoRecommendation).where(GeoRecommendation.analysis_revision_id == analysis.id)
        )
    }
    subjects_by_id = {UUID(s["id"]): s for s in analysis.input_snapshot["subjects"]}
    mention_corrections: list[GeoMentionCorrection] = []
    rec_corrections: list[GeoRecommendationCorrection] = []

    for dec in inline_review.subject_decisions:
        sub = subjects_by_id.get(dec.subject_id)
        if sub is None:
            continue
        if dec.mentioned is None or dec.recommendation == GeoRecommendationKind.UNKNOWN:
            has_unknown = True
        machine_mentioned = dec.subject_id in mention_rows
        if dec.mentioned is not None and dec.mentioned != machine_mentioned:
            if dec.mentioned:
                alias_label = (
                    sub["aliases"][0]["alias"] if sub.get("aliases") else sub["display_name"]
                )
                mention_corrections.append(
                    GeoMentionCorrection(
                        subject_id=dec.subject_id,
                        mention_count=1,
                        first_character_offset=0,
                        matched_aliases=[alias_label],
                    )
                )
            else:
                mention_corrections.append(
                    GeoMentionCorrection(
                        subject_id=dec.subject_id,
                        mention_count=0,
                        first_character_offset=None,
                        matched_aliases=[],
                    )
                )
        if dec.recommendation is not None:
            machine_rec = rec_rows.get(dec.subject_id)
            machine_kind = (
                GeoRecommendationKind(machine_rec.recommendation)
                if machine_rec is not None
                else GeoRecommendationKind.NOT_RECOMMENDED
            )
            machine_rank = machine_rec.rank if machine_rec is not None else None
            if dec.recommendation != machine_kind or dec.rank != machine_rank:
                rec_corrections.append(
                    GeoRecommendationCorrection(
                        subject_id=dec.subject_id,
                        recommendation=dec.recommendation,
                        rank=(
                            dec.rank
                            if dec.recommendation == GeoRecommendationKind.RECOMMENDED
                            else None
                        ),
                        rationale_excerpt=None,
                    )
                )

    if not mention_corrections and not rec_corrections:
        return None, has_unknown
    return (
        GeoReviewCorrectionPayload(
            schema_version=1,
            mentions=mention_corrections,
            recommendations=rec_corrections,
            claims=[],
            citations=[],
        ),
        has_unknown,
    )


def apply_manual_review_and_complete(
    db: Session,
    *,
    batch: GeoObservationBatch,
    run: GeoObservationRun,
    cmd: GeoManualPhase2Command,
    analysis: GeoAnalysisRevision,
    actor: User,
    inline_review: GeoManualInlineReview | None,
    request_id: str,
    now: datetime,
    from_analyzing: bool,
    review_reasons: list[str],
) -> SyncAnalysisOutcome:
    """在已持锁事务内物化引用归因、应用人工修正/确认并原子终结 Run 与阶段 2 命令。"""
    answer = db.scalar(select(GeoAnswerSnapshot).where(GeoAnswerSnapshot.run_id == run.id))
    assert answer is not None
    materialize_citation_links(db, answer_snapshot_id=answer.id)
    if inline_review is not None:
        apply_inline_citation_decisions(
            db,
            answer_snapshot_id=answer.id,
            inline_review=inline_review,
            actor_id=actor.id,
            now=now,
        )

    has_pending_candidates = (
        db.scalar(
            select(GeoCitationPublicationLink.id)
            .join(
                GeoAnswerCitation,
                GeoAnswerCitation.id == GeoCitationPublicationLink.citation_id,
            )
            .where(
                GeoAnswerCitation.answer_snapshot_id == answer.id,
                GeoCitationPublicationLink.link_status == "CANDIDATE",
            )
            .limit(1)
        )
        is not None
    )
    correction_payload = None
    has_unknown = False
    if inline_review is not None:
        correction_payload, has_unknown = build_inline_correction_payload(
            db, analysis=analysis, inline_review=inline_review
        )

    # 人工提交唯有在存在显式 confirm_all=True、无待确认候选引用、无未知判断且无规则复核原因时
    # 才能直达 COMPLETED；省略 inline_review 或 confirm_all=False 强制落入 NEEDS_REVIEW。
    force_needs_review = (
        bool(review_reasons)
        or has_pending_candidates
        or inline_review is None
        or not inline_review.confirm_all
        or has_unknown
    )
    if from_analyzing:
        run.status = run_transition(
            run_state(db, run),
            GeoRunStatus.NEEDS_REVIEW if force_needs_review else GeoRunStatus.COMPLETED,
        ).value
        run.finished_at = now if run.status == "COMPLETED" else None
        run.lease_token = run.lease_expires_at = None
        run.revision += 1
        db.flush()

        run.current_analysis_revision_id = analysis.id
        run.revision += 1
        db.flush()

    existing_review_id = db.scalar(
        select(GeoRunReview.id)
        .where(
            GeoRunReview.run_id == run.id,
            GeoRunReview.analysis_revision_id == analysis.id,
        )
        .order_by(GeoRunReview.created_at.desc(), GeoRunReview.id.desc())
        .limit(1)
    )
    should_record_review = inline_review is not None and (
        inline_review.confirm_all or correction_payload is not None
    )
    review_id: UUID | None = existing_review_id
    if should_record_review and existing_review_id is None:
        assert inline_review is not None
        decision = (
            GeoReviewDecision.CORRECTED
            if correction_payload is not None
            else GeoReviewDecision.CONFIRMED
        )
        review = GeoRunReview(
            run_id=run.id,
            analysis_revision_id=analysis.id,
            decision=decision.value,
            correction_payload=(
                correction_payload.model_dump(mode="json")
                if correction_payload is not None
                else None
            ),
            comment=inline_review.comment.strip()
            or (
                "同屏人工修正并确认"
                if decision == GeoReviewDecision.CORRECTED
                else "同屏人工确认"
            ),
            reviewer_id=actor.id,
        )
        db.add(review)
        db.flush()
        db.refresh(review)
        review_id = review.id
        if (
            run.status == "NEEDS_REVIEW"
            and inline_review.confirm_all
            and not has_unknown
            and not has_pending_candidates
        ):
            run.status = run_transition(run_state(db, run), GeoRunStatus.COMPLETED).value
            run.finished_at = now
            run.revision += 1
            db.flush()
        append_audit(
            db,
            AuditEntry(
                actor_id=actor.id,
                business_module=AuditModule.GEO_OBSERVATION,
                action="geo_observation_run.reviewed",
                target_type="GeoRunReview",
                target_id=review.id,
                request_id=request_id,
                outcome=AuditOutcome.SUCCESS,
                result_message="人工录入同屏确认已记录",
                details={
                    "facts": {
                        "run_id": str(run.id),
                        "analysis_revision_id": str(analysis.id),
                        "review_id": str(review.id),
                        "decision": review.decision,
                    }
                },
            ),
        )

    cmd.phase2_status = "COMPLETED"
    cmd.analysis_revision_id = analysis.id
    cmd.review_id = review_id
    cmd.last_error_code = None
    cmd.updated_at = now
    db.flush()

    refresh_batch(db, batch, now)
    links = list_run_citation_links(db, run.id)
    final_status = GeoRunStatus(run.status)
    db.commit()
    return final_status, analysis.id, review_id, links, dispatch_label(final_status)
