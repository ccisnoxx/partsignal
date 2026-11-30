"""人工同屏复核决定投影：引用归属确认/排除与主体修正负载构造。"""

from __future__ import annotations

from datetime import datetime
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.articles import ArticlePublication
from app.models.geo_analysis import (
    GeoAnalysisRevision,
    GeoEntityMention,
    GeoRecommendation,
)
from app.models.geo_answers import GeoAnswerCitation
from app.models.geo_citation_links import GeoCitationPublicationLink
from app.schemas.geo_analysis import (
    GeoMentionCorrection,
    GeoRecommendationCorrection,
    GeoRecommendationKind,
    GeoReviewCorrectionPayload,
)
from app.schemas.geo_daily_checklist import (
    GeoCitationLinkStatus,
    GeoCitationMatchMethod,
    GeoManualInlineReview,
)
from app.services.geo_citation_matching import _demote_other_effective_links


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
        elif existing is not None:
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
