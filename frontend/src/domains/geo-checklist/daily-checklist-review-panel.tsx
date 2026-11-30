import { InlineBanner } from '@/design-system/feedback/inline-banner';
import { Badge } from '@/design-system/primitives/badge';
import { Input } from '@/design-system/primitives/input';
import { Panel } from '@/design-system/workspace/panel';
import type { components } from '@/shared/api/generated/schema';
import type { ManualPreviewOut } from './daily-checklist.api';
import { linkStatusLabels } from './daily-checklist.model';

export type SubjectDecisionDraft = {
  subject_id: string;
  mentioned: 'YES' | 'NO' | 'UNKNOWN';
  recommendation: components['schemas']['GeoRecommendationKind'];
  rank: string;
};

export type CitationDecisionDraft = 'PENDING' | 'CONFIRM' | 'REJECT';

const selectClass =
  'h-8 rounded-[var(--radius-control)] border border-border-default bg-surface-panel px-2 text-xs text-text-primary outline-none transition-[color,border-color,box-shadow] duration-150 hover:border-border-strong focus-visible:border-ring focus-visible:ring-[length:var(--focus-ring-width)] focus-visible:ring-ring/50';

type Props = {
  preview: ManualPreviewOut | null;
  isPreviewFresh: boolean;
  subjectDecisions: Record<string, SubjectDecisionDraft>;
  citationDecisions: Record<string, CitationDecisionDraft>;
  onSubjectChange: (subjectId: string, next: SubjectDecisionDraft) => void;
  onCitationChange: (normalizedUrl: string, next: CitationDecisionDraft) => void;
};

export function createInitialSubjectDecisions(
  preview: ManualPreviewOut,
): Record<string, SubjectDecisionDraft> {
  const map: Record<string, SubjectDecisionDraft> = {};
  for (const sub of preview.subjects) {
    map[sub.subject_id] = {
      subject_id: sub.subject_id,
      mentioned: sub.mentioned ? 'YES' : 'NO',
      recommendation: sub.recommendation,
      rank: sub.rank != null ? String(sub.rank) : '',
    };
  }
  return map;
}

export function createInitialCitationDecisions(
  preview: ManualPreviewOut,
): Record<string, CitationDecisionDraft> {
  const map: Record<string, CitationDecisionDraft> = {};
  for (const item of preview.citation_suggestions) {
    if (item.suggested_article_publication_id && item.suggested_link_status === 'CANDIDATE') {
      map[item.normalized_url] = 'PENDING';
    }
  }
  return map;
}

export function DailyChecklistReviewPanel({
  preview,
  isPreviewFresh,
  subjectDecisions,
  citationDecisions,
  onSubjectChange,
  onCitationChange,
}: Props) {
  const hasUnknownSubject = Object.values(subjectDecisions).some(
    (d) => d.mentioned === 'UNKNOWN' || d.recommendation === 'UNKNOWN',
  );
  const hasUnresolvedCandidate = Boolean(
    preview?.citation_suggestions.some(
      (c) =>
        c.suggested_article_publication_id
        && c.suggested_link_status === 'CANDIDATE'
        && (citationDecisions[c.normalized_url] ?? 'PENDING') === 'PENDING',
    ),
  );

  return (
    <Panel title="预判结果 · 人工逐项核对">
      {!preview ? (
        <div className="space-y-3">
          <p className="text-xs leading-relaxed text-text-muted">
            请先粘贴回答原文，点击“自动规则预判”识别品牌/产品提及、推荐判断及发布台账 URL 匹配。
          </p>
          <InlineBanner tone="warning">
            未运行预判或未显式确认时，保存后的记录将进入“待判断（NEEDS_REVIEW）”，不会计入领导看板有效指标。
          </InlineBanner>
        </div>
      ) : (
        <div className="space-y-4">
          {!isPreviewFresh && (
            <InlineBanner role="alert" tone="warning">
              回答原文或引用 URL 在预判后已修改，当前预判结果已失效，请重新点击“自动规则预判”后再确认。
            </InlineBanner>
          )}

          {preview.review_required_reasons.length > 0 && (
            <InlineBanner tone="info">
              规则提示需重点人工复核：{preview.review_required_reasons.join('；')}
            </InlineBanner>
          )}

          <div className="space-y-2.5">
            <p className="text-xs font-medium text-text-secondary">监测主体判断（可逐项修正）</p>
            <ul className="space-y-2.5">
              {preview.subjects.map((sub) => {
                const draft = subjectDecisions[sub.subject_id] ?? {
                  subject_id: sub.subject_id,
                  mentioned: sub.mentioned ? 'YES' : 'NO',
                  recommendation: sub.recommendation,
                  rank: sub.rank != null ? String(sub.rank) : '',
                };
                return (
                  <li
                    className="space-y-2 rounded-[var(--radius-control)] border border-border-subtle bg-surface-raised/50 p-2.5"
                    key={sub.subject_id}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-text-primary">{sub.display_name}</span>
                      <div className="flex flex-wrap gap-1">
                        <Badge variant={sub.mentioned ? 'success' : 'secondary'}>
                          规则：{sub.mentioned ? `提及 ${sub.mention_count} 次` : '未提及'}
                        </Badge>
                        {sub.matched_aliases.length > 0 && (
                          <Badge variant="outline">命中：{sub.matched_aliases.slice(0, 2).join('、')}</Badge>
                        )}
                      </div>
                    </div>

                    <div className="grid gap-2 sm:grid-cols-3">
                      <label className="space-y-1 text-[11px]">
                        <span className="block text-text-muted">是否提及</span>
                        <select
                          aria-label={`${sub.display_name} 是否提及`}
                          className={`${selectClass} w-full`}
                          disabled={!isPreviewFresh}
                          onChange={(e) => {
                            const nextMentioned = e.target.value as SubjectDecisionDraft['mentioned'];
                            onSubjectChange(sub.subject_id, {
                              ...draft,
                              mentioned: nextMentioned,
                              recommendation:
                                nextMentioned === 'NO' ? 'NOT_RECOMMENDED' : draft.recommendation,
                              rank: nextMentioned === 'NO' ? '' : draft.rank,
                            });
                          }}
                          value={draft.mentioned}
                        >
                          <option value="YES">已提及</option>
                          <option value="NO">未提及</option>
                          <option value="UNKNOWN">待定（留待复核）</option>
                        </select>
                      </label>

                      <label className="space-y-1 text-[11px]">
                        <span className="block text-text-muted">推荐判断</span>
                        <select
                          aria-label={`${sub.display_name} 推荐判断`}
                          className={`${selectClass} w-full`}
                          disabled={!isPreviewFresh}
                          onChange={(e) => {
                            const nextRec = e.target.value as SubjectDecisionDraft['recommendation'];
                            onSubjectChange(sub.subject_id, {
                              ...draft,
                              recommendation: nextRec,
                              rank: nextRec === 'RECOMMENDED' ? draft.rank : '',
                            });
                          }}
                          value={draft.recommendation}
                        >
                          <option value="NOT_RECOMMENDED">未推荐</option>
                          <option value="RECOMMENDED">明确推荐</option>
                          <option value="UNKNOWN">无法判断</option>
                        </select>
                      </label>

                      <label className="space-y-1 text-[11px]">
                        <span className="block text-text-muted">推荐排名</span>
                        <Input
                          aria-label={`${sub.display_name} 推荐排名`}
                          className="h-8 text-xs"
                          disabled={!isPreviewFresh || draft.recommendation !== 'RECOMMENDED'}
                          max={100}
                          min={1}
                          onChange={(e) =>
                            onSubjectChange(sub.subject_id, { ...draft, rank: e.target.value })
                          }
                          placeholder="1-100"
                          type="number"
                          value={draft.rank}
                        />
                      </label>
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>

          {preview.citation_suggestions.length > 0 && (
            <div className="space-y-2 border-t border-border-subtle pt-3">
              <p className="text-xs font-medium text-text-secondary">引用归因建议（候选需人工确认）</p>
              <ul className="space-y-2 text-xs">
                {preview.citation_suggestions.map((c) => {
                  const decision = citationDecisions[c.normalized_url] ?? 'PENDING';
                  const isCandidate =
                    Boolean(c.suggested_article_publication_id)
                    && c.suggested_link_status === 'CANDIDATE';
                  return (
                    <li
                      className="space-y-2 rounded-[var(--radius-control)] border border-border-subtle bg-surface-raised/60 p-2.5"
                      key={c.normalized_url}
                    >
                      <p className="truncate font-mono text-[11px] text-text-muted">{c.original_url}</p>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        {c.suggested_link_status ? (
                          <Badge variant={c.suggested_link_status === 'AUTO_EXACT' ? 'success' : 'warning'}>
                            {linkStatusLabels[c.suggested_link_status]} · {c.suggested_publication_title}
                          </Badge>
                        ) : (
                          <span className="text-[11px] text-text-muted">未匹配我方发布台账</span>
                        )}
                        {isCandidate && (
                          <select
                            aria-label={`引用 ${c.original_url} 归属判断`}
                            className={selectClass}
                            disabled={!isPreviewFresh}
                            onChange={(e) =>
                              onCitationChange(
                                c.normalized_url,
                                e.target.value as CitationDecisionDraft,
                              )
                            }
                            value={decision}
                          >
                            <option value="PENDING">暂定（进入待判断）</option>
                            <option value="CONFIRM">确认为我方文章</option>
                            <option value="REJECT">排除此匹配</option>
                          </select>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}

          {(hasUnknownSubject || hasUnresolvedCandidate) && isPreviewFresh && (
            <InlineBanner tone="warning">
              当前仍存在“待定/无法判断”主体或未处理的候选引用，保存后该记录将进入“待判断（NEEDS_REVIEW）”。
            </InlineBanner>
          )}
        </div>
      )}

      <InlineBanner className="mt-4" tone="neutral">
        规则预判仅作辅助。只有运行最新预判并由操作人员显式勾选确认后，结果才会进入领导效果看板。
      </InlineBanner>
    </Panel>
  );
}
