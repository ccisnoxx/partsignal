"""Slice 1C：人工提交后的同步确定性分析、引用归因落库与同屏人工确认。"""

from __future__ import annotations

from datetime import timedelta
from typing import Literal
from uuid import UUID, uuid4

from sqlalchemy import select
from sqlalchemy.exc import DBAPIError
from sqlalchemy.orm import Session

from app.audit import append_audit
from app.audit_types import AuditEntry, AuditModule, AuditOutcome
from app.errors import AppError, not_found
from app.models.geo_analysis import GeoAnalysisRevision, GeoRunReview
from app.models.geo_analysis_worker import GeoAnalysisJob
from app.models.geo_answers import GeoAnswerCitation, GeoAnswerSnapshot
from app.models.geo_citation_links import GeoCitationPublicationLink
from app.models.geo_runs import GeoObservationBatch, GeoObservationRun
from app.models.geo_surfaces import GeoCollectionProfile
from app.models.identity import User
from app.schemas.geo_analysis import GeoReviewDecision
from app.schemas.geo_daily_checklist import (
    GeoCitationPublicationLinkOut,
    GeoManualInlineReview,
)
from app.schemas.geo_runs import GeoRunStatus
from app.services import geo_analysis_execution as execution
from app.services.geo_analysis_inputs import prepare_revision
from app.services.geo_analysis_runs import ANALYSIS_LEASE_SECONDS
from app.services.geo_citation_matching import (
    list_run_citation_links,
    materialize_citation_links,
)
from app.services.geo_manual_inline_review import (
    apply_inline_citation_decisions,
    build_inline_correction_payload,
)
from app.services.geo_run_lifecycle import database_now, lock_run, refresh_batch, run_state
from app.services.geo_run_policy import run_transition

type SyncAnalysisDispatch = Literal["SYNC_COMPLETED", "SYNC_NEEDS_REVIEW", "NOT_IMPLEMENTED"]
type SyncAnalysisOutcome = tuple[
    GeoRunStatus,
    UUID | None,
    UUID | None,
    list[GeoCitationPublicationLinkOut],
    SyncAnalysisDispatch,
]


def _is_serialization_failure(error: DBAPIError) -> bool:
    orig = error.orig
    return (
        getattr(orig, "sqlstate", None) == "40001"
        or getattr(orig, "pgcode", None) == "40001"
    )


def _dispatch_label(status: GeoRunStatus) -> SyncAnalysisDispatch:
    if status == GeoRunStatus.COMPLETED:
        return "SYNC_COMPLETED"
    if status == GeoRunStatus.NEEDS_REVIEW:
        return "SYNC_NEEDS_REVIEW"
    return "NOT_IMPLEMENTED"


def _snapshot_sync_outcome(db: Session, run: GeoObservationRun) -> SyncAnalysisOutcome:
    latest_review_id = db.scalar(
        select(GeoRunReview.id)
        .where(GeoRunReview.run_id == run.id)
        .order_by(GeoRunReview.created_at.desc(), GeoRunReview.id.desc())
        .limit(1)
    )
    links = list_run_citation_links(db, run.id)
    final_status = GeoRunStatus(run.status)
    return (
        final_status,
        run.current_analysis_revision_id,
        latest_review_id,
        links,
        _dispatch_label(final_status),
    )


def _lock_profile_and_run(
    db: Session, *, run_id: UUID, profile_id: UUID | None
) -> tuple[GeoObservationBatch, GeoObservationRun]:
    if profile_id is not None:
        # 与 _lock_entry 保持相同锁序（profile -> batch -> run），消除并发提交与分析间 AB-BA 死锁。
        db.execute(
            select(GeoCollectionProfile.id)
            .where(GeoCollectionProfile.id == profile_id)
            .with_for_update()
        ).all()
    locked = lock_run(db, run_id)
    if locked is None:
        raise not_found("GEO 运行")
    return locked


def _find_pending_unclaimed_analysis_id(db: Session, run_id: UUID) -> UUID | None:
    return db.scalar(
        select(GeoAnalysisRevision.id)
        .join(GeoAnalysisJob, GeoAnalysisJob.analysis_revision_id == GeoAnalysisRevision.id)
        .where(
            GeoAnalysisRevision.run_id == run_id,
            GeoAnalysisRevision.analyzer_type == "DETERMINISTIC",
            GeoAnalysisRevision.status == "PENDING",
            GeoAnalysisJob.claimed_at.is_(None),
        )
        .order_by(GeoAnalysisRevision.revision.desc())
        .limit(1)
    )


def _prepare_revision_in_rr(
    db: Session, *, run_id: UUID, profile_id: UUID | None
) -> tuple[UUID | None, bool]:
    entered_rr = False
    try:
        db.connection(execution_options={"isolation_level": "REPEATABLE READ"})
        entered_rr = True
        _batch, run = _lock_profile_and_run(db, run_id=run_id, profile_id=profile_id)
        if run.status != "COLLECTED":
            db.rollback()
            return None, True
        analysis_id = prepare_revision(db, run, current_dictionary=False)
        db.commit()
        return analysis_id, False
    except DBAPIError as exc:
        db.rollback()
        if _is_serialization_failure(exc):
            return None, True
        raise
    except Exception:
        db.rollback()
        raise
    finally:
        if entered_rr and not db.in_transaction():
            db.connection(execution_options={"isolation_level": "READ COMMITTED"})
            db.rollback()


def _execute_sync_analysis_phase2b(
    db: Session,
    *,
    batch: GeoObservationBatch,
    run: GeoObservationRun,
    analysis: GeoAnalysisRevision,
    job: GeoAnalysisJob,
    actor: User,
    inline_review: GeoManualInlineReview | None,
    request_id: str,
) -> SyncAnalysisOutcome:
    try:
        now = database_now(db)
        token = uuid4()
        job.claimed_at = now
        job.lease_token = token
        job.lease_expires_at = now + timedelta(seconds=ANALYSIS_LEASE_SECONDS)
        run.status = run_transition(run_state(db, run), GeoRunStatus.ANALYZING).value
        run.lease_token, run.lease_expires_at = token, job.lease_expires_at
        run.revision += 1
        db.flush()

        analysis_input = execution.load_analysis_input(db, analysis)
        result = execution.analyze(analysis_input)
        execution.add_results(db, analysis.id, result)
        db.flush()
        job.lease_token = job.lease_expires_at = None
        db.flush()
        analysis.status, analysis.finished_at = "COMPLETED", now
        analysis.confidence_summary = {"mentions": None, "recommendations": None, "claims": None}
        analysis.review_required_reasons = list(result.review_required_reasons)
        db.flush()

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

        force_needs_review = (
            bool(result.review_required_reasons)
            or has_pending_candidates
            or inline_review is None
            or not inline_review.confirm_all
            or has_unknown
        )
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

        # 仅在人工明确确认或显式提交修正时写入 GeoRunReview，避免将未审阅规则结果伪造为已人工确认。
        should_record_review = inline_review is not None and (
            inline_review.confirm_all or correction_payload is not None
        )
        review_id: UUID | None = None
        if should_record_review:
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

        refresh_batch(db, batch, now)
        links = list_run_citation_links(db, run.id)
        final_status = GeoRunStatus(run.status)
        db.commit()
        return final_status, analysis.id, review_id, links, _dispatch_label(final_status)
    except Exception:
        db.rollback()
        raise


def run_sync_analysis_after_manual_submit(
    db: Session,
    *,
    run_id: UUID,
    actor: User,
    inline_review: GeoManualInlineReview | None,
    request_id: str,
) -> SyncAnalysisOutcome:
    """人工回答冻结提交后幂等完成确定性分析、引用分级归因与可选同屏人工确认。"""
    db.rollback()
    profile_id = db.scalar(
        select(GeoObservationRun.collection_profile_id).where(GeoObservationRun.id == run_id)
    )
    db.rollback()

    for _attempt in range(3):
        db.connection(execution_options={"isolation_level": "READ COMMITTED"})
        batch, run = _lock_profile_and_run(db, run_id=run_id, profile_id=profile_id)
        if run.status != "COLLECTED":
            # 已被并发幂等重放或后台执行推进：幂等返回当前权威结果，不重复分析或写复核。
            snapshot = _snapshot_sync_outcome(db, run)
            db.rollback()
            return snapshot

        analysis_id = _find_pending_unclaimed_analysis_id(db, run.id)
        if analysis_id is None:
            db.rollback()
            prepared_id, should_retry = _prepare_revision_in_rr(
                db, run_id=run_id, profile_id=profile_id
            )
            if should_retry:
                continue
            analysis_id = prepared_id
            db.connection(execution_options={"isolation_level": "READ COMMITTED"})
            batch, run = _lock_profile_and_run(db, run_id=run_id, profile_id=profile_id)
            if run.status != "COLLECTED":
                snapshot = _snapshot_sync_outcome(db, run)
                db.rollback()
                return snapshot

        assert analysis_id is not None
        analysis = db.scalar(
            select(GeoAnalysisRevision)
            .where(GeoAnalysisRevision.id == analysis_id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        job = db.scalar(
            select(GeoAnalysisJob)
            .where(GeoAnalysisJob.analysis_revision_id == analysis_id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        if (
            analysis is None
            or job is None
            or analysis.status != "PENDING"
            or job.claimed_at is not None
        ):
            db.rollback()
            continue

        return _execute_sync_analysis_phase2b(
            db,
            batch=batch,
            run=run,
            analysis=analysis,
            job=job,
            actor=actor,
            inline_review=inline_review,
            request_id=request_id,
        )

    db.connection(execution_options={"isolation_level": "READ COMMITTED"})
    _batch, run = _lock_profile_and_run(db, run_id=run_id, profile_id=profile_id)
    if run.status != "COLLECTED":
        snapshot = _snapshot_sync_outcome(db, run)
        db.rollback()
        return snapshot
    db.rollback()
    raise AppError("CONFLICT", "同步分析存在并发冲突，请使用同一幂等键重试", 409)
