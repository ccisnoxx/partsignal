"""人工提交阶段 2 唯一权威终结器：同步提交/幂等重放与后台恢复共享同一状态裁决路径。"""

from __future__ import annotations

from datetime import timedelta
from uuid import UUID, uuid4

from sqlalchemy import select
from sqlalchemy.exc import DBAPIError
from sqlalchemy.orm import Session

from app.errors import AppError, not_found
from app.models.geo_analysis import GeoAnalysisRevision, GeoRunReview
from app.models.geo_analysis_worker import GeoAnalysisJob
from app.models.geo_manual_collection import (
    TERMINAL_PHASE2_STATUSES,
    GeoManualPhase2Command,
    GeoManualSubmission,
)
from app.models.geo_runs import GeoObservationBatch, GeoObservationRun
from app.models.geo_surfaces import GeoCollectionProfile
from app.models.identity import User
from app.schemas.geo_daily_checklist import GeoManualInlineReview
from app.schemas.geo_runs import GeoRunStatus
from app.services import geo_analysis_execution as execution
from app.services.geo_analysis_inputs import prepare_revision
from app.services.geo_analysis_runs import ANALYSIS_LEASE_SECONDS
from app.services.geo_citation_matching import list_run_citation_links
from app.services.geo_manual_inline_review import (
    SyncAnalysisDispatch,
    SyncAnalysisOutcome,
    apply_manual_review_and_complete,
    dispatch_label,
)
from app.services.geo_run_lifecycle import database_now, lock_run, run_state
from app.services.geo_run_policy import run_transition

__all__ = ["SyncAnalysisDispatch", "SyncAnalysisOutcome", "finalize_manual_submission"]


def _is_serialization_failure(error: DBAPIError) -> bool:
    orig = error.orig
    return (
        getattr(orig, "sqlstate", None) == "40001"
        or getattr(orig, "pgcode", None) == "40001"
    )


def _classify_error_code(exc: Exception) -> str:
    if isinstance(exc, AppError):
        return exc.code[:64]
    if isinstance(exc, DBAPIError):
        return "DATABASE_ERROR"
    return "PHASE2_EXECUTION_FAILED"


def _snapshot_sync_outcome(db: Session, run: GeoObservationRun) -> SyncAnalysisOutcome:
    latest_review_id = (
        db.scalar(
            select(GeoRunReview.id)
            .where(
                GeoRunReview.run_id == run.id,
                GeoRunReview.analysis_revision_id == run.current_analysis_revision_id,
            )
            .order_by(GeoRunReview.created_at.desc(), GeoRunReview.id.desc())
            .limit(1)
        )
        if run.current_analysis_revision_id is not None
        else None
    )
    links = list_run_citation_links(db, run.id)
    final_status = GeoRunStatus(run.status)
    return (
        final_status,
        run.current_analysis_revision_id,
        latest_review_id,
        links,
        dispatch_label(final_status),
    )


def _lock_profile_run_and_command(
    db: Session,
    *,
    run_id: UUID,
    profile_id: UUID | None,
    submission_identity_hash: str,
) -> tuple[GeoObservationBatch, GeoObservationRun, GeoManualPhase2Command]:
    if profile_id is not None:
        # 严格保持 profile -> batch -> run -> command 锁序，消除并发提交与分析间 AB-BA 死锁。
        db.execute(
            select(GeoCollectionProfile.id)
            .where(GeoCollectionProfile.id == profile_id)
            .with_for_update()
        ).all()
    locked = lock_run(db, run_id)
    if locked is None:
        raise not_found("GEO 运行")
    cmd = db.scalar(
        select(GeoManualPhase2Command)
        .where(GeoManualPhase2Command.submission_identity_hash == submission_identity_hash)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if cmd is None:
        raise not_found("人工提交阶段 2 命令")
    return locked[0], locked[1], cmd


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
        if profile_id is not None:
            db.execute(
                select(GeoCollectionProfile.id)
                .where(GeoCollectionProfile.id == profile_id)
                .with_for_update()
            ).all()
        locked = lock_run(db, run_id)
        if locked is None:
            raise not_found("GEO 运行")
        if locked[1].status != "COLLECTED":
            db.rollback()
            return None, True
        analysis_id = prepare_revision(db, locked[1], current_dictionary=False)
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


def _record_retryable_failure(
    db: Session, *, submission_identity_hash: str, error_code: str
) -> None:
    """回滚失败的阶段 2b 事务后，仅标 outbox 为 FAILED_RETRYABLE，不锁死 Run。"""
    try:
        db.rollback()
        db.connection(execution_options={"isolation_level": "READ COMMITTED"})
        cmd = db.scalar(
            select(GeoManualPhase2Command)
            .where(GeoManualPhase2Command.submission_identity_hash == submission_identity_hash)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        if cmd is None or cmd.phase2_status == "COMPLETED":
            db.rollback()
            return
        now = database_now(db)
        cmd.phase2_status = "FAILED_RETRYABLE"
        cmd.attempt_count += 1
        cmd.last_error_code = error_code[:64]
        cmd.updated_at = now
        db.commit()
    except Exception:
        db.rollback()


def _execute_manual_phase2b(
    db: Session,
    *,
    batch: GeoObservationBatch,
    run: GeoObservationRun,
    cmd: GeoManualPhase2Command,
    analysis: GeoAnalysisRevision,
    job: GeoAnalysisJob,
    actor: User,
    inline_review: GeoManualInlineReview | None,
    request_id: str,
) -> SyncAnalysisOutcome:
    now = database_now(db)
    cmd.phase2_status = "RUNNING"
    cmd.attempt_count += 1
    cmd.updated_at = now
    db.flush()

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

    return apply_manual_review_and_complete(
        db,
        batch=batch,
        run=run,
        cmd=cmd,
        analysis=analysis,
        actor=actor,
        inline_review=inline_review,
        request_id=request_id,
        now=now,
        from_analyzing=True,
        review_reasons=list(result.review_required_reasons),
    )


def finalize_manual_submission(
    db: Session,
    *,
    submission_identity_hash: str,
    request_id: str | None = None,
) -> SyncAnalysisOutcome:
    """人工提交阶段 2 的唯一终结器：读取持久化命令，幂等完成分析、引用归因与人工复核。"""
    db.rollback()
    submission = db.get(GeoManualSubmission, submission_identity_hash)
    if submission is None:
        raise not_found("人工提交记录")
    cmd_meta = db.get(GeoManualPhase2Command, submission_identity_hash)
    if cmd_meta is None:
        raise not_found("人工提交阶段 2 命令")
    actor = db.get(User, submission.submitted_by)
    if actor is None:
        raise not_found("提交人")
    profile_id = db.scalar(
        select(GeoObservationRun.collection_profile_id).where(
            GeoObservationRun.id == submission.run_id
        )
    )
    effective_request_id = (request_id or cmd_meta.request_id).strip()[:128] or cmd_meta.request_id
    inline_review = (
        GeoManualInlineReview.model_validate(cmd_meta.inline_review_payload)
        if cmd_meta.inline_review_payload is not None
        else None
    )
    run_id = submission.run_id
    db.rollback()

    for _attempt in range(3):
        db.connection(execution_options={"isolation_level": "READ COMMITTED"})
        batch, run, cmd = _lock_profile_run_and_command(
            db,
            run_id=run_id,
            profile_id=profile_id,
            submission_identity_hash=submission_identity_hash,
        )
        if cmd.phase2_status in TERMINAL_PHASE2_STATUSES:
            snapshot = _snapshot_sync_outcome(db, run)
            db.rollback()
            return snapshot

        if run.status == "COMPLETED" and run.current_analysis_revision_id is not None:
            now = database_now(db)
            latest_review_id = db.scalar(
                select(GeoRunReview.id)
                .where(
                    GeoRunReview.run_id == run.id,
                    GeoRunReview.analysis_revision_id == run.current_analysis_revision_id,
                )
                .order_by(GeoRunReview.created_at.desc(), GeoRunReview.id.desc())
                .limit(1)
            )
            cmd.phase2_status = "COMPLETED"
            cmd.analysis_revision_id = run.current_analysis_revision_id
            cmd.review_id = latest_review_id
            cmd.attempt_count = max(cmd.attempt_count, 1)
            cmd.last_error_code = None
            cmd.updated_at = now
            snapshot = _snapshot_sync_outcome(db, run)
            db.commit()
            return snapshot

        if run.status in {"FAILED", "CANCELLED"}:
            now = database_now(db)
            if run.current_analysis_revision_id is not None:
                cmd.phase2_status = "COMPLETED"
                cmd.analysis_revision_id = run.current_analysis_revision_id
                cmd.attempt_count = max(cmd.attempt_count, 1)
                cmd.last_error_code = None
            else:
                cmd.phase2_status = "SUPERSEDED"
                cmd.last_error_code = "RUN_ALREADY_TERMINAL"
            cmd.updated_at = now
            snapshot = _snapshot_sync_outcome(db, run)
            db.commit()
            return snapshot

        if run.status == "NEEDS_REVIEW" and run.current_analysis_revision_id is not None:
            analysis = db.get(GeoAnalysisRevision, run.current_analysis_revision_id)
            if analysis is None:
                db.rollback()
                raise AppError(
                    "INVALID_STATE_TRANSITION",
                    "缺少当前分析版本，无法完成人工复核对账",
                    409,
                )
            try:
                now = database_now(db)
                cmd.phase2_status = "RUNNING"
                cmd.attempt_count += 1
                cmd.updated_at = now
                db.flush()
                return apply_manual_review_and_complete(
                    db,
                    batch=batch,
                    run=run,
                    cmd=cmd,
                    analysis=analysis,
                    actor=actor,
                    inline_review=inline_review,
                    request_id=effective_request_id,
                    now=now,
                    from_analyzing=False,
                    review_reasons=list(analysis.review_required_reasons or []),
                )
            except Exception as exc:
                _record_retryable_failure(
                    db,
                    submission_identity_hash=submission_identity_hash,
                    error_code=_classify_error_code(exc),
                )
                raise

        if run.status != "COLLECTED":
            db.rollback()
            if run.status == "ANALYZING":
                continue
            raise AppError(
                "INVALID_STATE_TRANSITION",
                f"运行状态为 {run.status}，无法完成未终结的人工阶段 2 命令",
                409,
            )

        analysis_id = _find_pending_unclaimed_analysis_id(db, run.id)
        if analysis_id is None:
            db.rollback()
            try:
                prepared_id, should_retry = _prepare_revision_in_rr(
                    db, run_id=run_id, profile_id=profile_id
                )
            except Exception as exc:
                _record_retryable_failure(
                    db,
                    submission_identity_hash=submission_identity_hash,
                    error_code=_classify_error_code(exc),
                )
                raise
            if should_retry:
                continue
            analysis_id = prepared_id
            db.connection(execution_options={"isolation_level": "READ COMMITTED"})
            batch, run, cmd = _lock_profile_run_and_command(
                db,
                run_id=run_id,
                profile_id=profile_id,
                submission_identity_hash=submission_identity_hash,
            )
            if cmd.phase2_status in TERMINAL_PHASE2_STATUSES:
                snapshot = _snapshot_sync_outcome(db, run)
                db.rollback()
                return snapshot
            if run.status != "COLLECTED":
                db.rollback()
                continue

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

        try:
            return _execute_manual_phase2b(
                db,
                batch=batch,
                run=run,
                cmd=cmd,
                analysis=analysis,
                job=job,
                actor=actor,
                inline_review=inline_review,
                request_id=effective_request_id,
            )
        except Exception as exc:
            _record_retryable_failure(
                db,
                submission_identity_hash=submission_identity_hash,
                error_code=_classify_error_code(exc),
            )
            raise

    db.connection(execution_options={"isolation_level": "READ COMMITTED"})
    _batch, run, cmd = _lock_profile_run_and_command(
        db,
        run_id=run_id,
        profile_id=profile_id,
        submission_identity_hash=submission_identity_hash,
    )
    if cmd.phase2_status in TERMINAL_PHASE2_STATUSES:
        snapshot = _snapshot_sync_outcome(db, run)
        db.rollback()
        return snapshot
    db.rollback()
    raise AppError("CONFLICT", "同步分析存在并发冲突，请使用同一幂等键重试", 409)
