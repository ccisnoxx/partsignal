import { useMutation } from '@tanstack/react-query';
import { AlertTriangleIcon, ArrowLeftIcon, CopyIcon, SparklesIcon } from 'lucide-react';
import { useMemo, useState } from 'react';

import { InlineBanner } from '@/design-system/feedback/inline-banner';
import { Badge } from '@/design-system/primitives/badge';
import { Button } from '@/design-system/primitives/button';
import { Input } from '@/design-system/primitives/input';
import { Textarea } from '@/design-system/primitives/textarea';
import { Panel } from '@/design-system/workspace/panel';
import type { components } from '@/shared/api/generated/schema';
import {
  BUSINESS_TIMEZONE_LABEL,
  parseBusinessDateTimeLocalToIso,
} from '@/shared/lib/business-time';
import {
  previewManualObservation,
  submitManualObservation,
  type DailyChecklistItem,
  type ManualEntryContext,
  type ManualPreviewOut,
  type RunStatus,
} from './daily-checklist.api';
import {
  buildPreviewFingerprint,
  createStableManualIdempotencyKey,
  extractInitialCaptureDraft,
  promptCategoryLabels,
} from './daily-checklist.model';
import { DailyChecklistFailDialog } from './daily-checklist-fail-dialog';
import {
  createInitialCitationDecisions,
  createInitialSubjectDecisions,
  DailyChecklistReviewPanel,
  type CitationDecisionDraft,
  type SubjectDecisionDraft,
} from './daily-checklist-review-panel';
import { DailyChecklistScreenshotField } from './daily-checklist-screenshot';

type Props = {
  item: DailyChecklistItem;
  csrfToken: string | null;
  expectedDraftRevision?: number;
  initialDraft?: ManualEntryContext['draft'];
  onCompleted: (finalStatus: RunStatus) => Promise<void>;
  onClose: () => void;
};

const selectClass =
  'h-9 w-full rounded-[var(--radius-control)] border border-border-default bg-surface-panel px-3 text-[13px] text-text-primary outline-none transition-[color,border-color,box-shadow] duration-150 hover:border-border-strong focus-visible:border-ring focus-visible:ring-[length:var(--focus-ring-width)] focus-visible:ring-ring/50';

function parseUrls(raw: string): string[] {
  return raw
    .split(/[\n,]/)
    .map((u) => u.trim())
    .filter((u) => u.startsWith('http://') || u.startsWith('https://'));
}

export function DailyChecklistCapture({
  item,
  csrfToken,
  expectedDraftRevision = 0,
  initialDraft,
  onCompleted,
  onClose,
}: Props) {
  const [initialFields] = useState(() => extractInitialCaptureDraft(initialDraft));
  const [answerText, setAnswerText] = useState(initialFields.answerText);
  const [actualPrompt, setActualPrompt] = useState('');
  const [collectedAt, setCollectedAt] = useState(initialFields.collectedAt);
  const [webSearch, setWebSearch] = useState<'UNKNOWN' | 'YES' | 'NO'>(initialFields.webSearch);
  const [citStatus, setCitStatus] = useState<'COMPLETE' | 'NONE' | 'PARTIAL' | 'UNKNOWN'>(
    initialFields.citStatus,
  );
  const [missingReason, setMissingReason] = useState(initialFields.missingReason);
  const [citationsText, setCitationsText] = useState(initialFields.citationsText);
  const [screenshotFileId, setScreenshotFileId] = useState<string | null>(
    initialFields.screenshotFileId,
  );
  const [screenshotBusy, setScreenshotBusy] = useState(false);

  // 真实人工确认：默认 false，仅在运行最新预判后才允许显式勾选确认
  const [confirmAll, setConfirmAll] = useState(false);
  const [comment, setComment] = useState('');
  const [preview, setPreview] = useState<ManualPreviewOut | null>(null);
  const [previewFingerprint, setPreviewFingerprint] = useState<string | null>(null);
  const [subjectDecisions, setSubjectDecisions] = useState<Record<string, SubjectDecisionDraft>>({});
  const [citationDecisions, setCitationDecisions] = useState<Record<string, CitationDecisionDraft>>({});

  // 稳定幂等键：同一次录入会话内固定不变，确保响应丢失后重试可命中服务端原回执
  const [idempotencyKey, setIdempotencyKey] = useState(() =>
    createStableManualIdempotencyKey(item.run_id),
  );

  const [showFail, setShowFail] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [copiedHint, setCopiedHint] = useState(false);

  const parsedUrls = useMemo(() => parseUrls(citationsText), [citationsText]);
  const currentFingerprint = useMemo(
    () => buildPreviewFingerprint(answerText, parsedUrls),
    [answerText, parsedUrls],
  );
  const isPreviewFresh = Boolean(preview && previewFingerprint === currentFingerprint);
  const effectiveConfirmAll = isPreviewFresh && confirmAll;
  const missingRequiredScreenshot = item.require_screenshot && !screenshotFileId;

  function invalidateConfirmationIfStale(nextAnswer: string, nextCitations: string) {
    const nextFp = buildPreviewFingerprint(nextAnswer, parseUrls(nextCitations));
    if (previewFingerprint && nextFp !== previewFingerprint) {
      setConfirmAll(false);
    }
  }

  const previewMutation = useMutation({
    mutationFn: async (snapshot: { answerText: string; parsedUrls: string[] }) => {
      if (!csrfToken) throw new Error('缺少 CSRF 令牌');
      const snapshotAnswer = snapshot.answerText;
      const snapshotUrls = snapshot.parsedUrls;
      const data = await previewManualObservation(
        item.run_id,
        {
          answer_text: snapshotAnswer,
          citations: snapshotUrls.map((original_url) => ({ original_url })),
        },
        csrfToken,
      );
      return { data, snapshotAnswer, snapshotUrls };
    },
    onSuccess: ({ data, snapshotAnswer, snapshotUrls }) => {
      let boundUrls = snapshotUrls;
      if (data.extracted_urls.length > 0 && snapshotUrls.length === 0) {
        boundUrls = data.extracted_urls;
        setCitationsText(data.extracted_urls.join('\n'));
        setCitStatus('COMPLETE');
      }
      setPreview(data);
      setPreviewFingerprint(buildPreviewFingerprint(snapshotAnswer, boundUrls));
      setSubjectDecisions(createInitialSubjectDecisions(data));
      setCitationDecisions(createInitialCitationDecisions(data));
      setConfirmAll(false);
      setErrorMsg(null);
    },
    onError: (err) => setErrorMsg(err instanceof Error ? err.message : '规则预判失败'),
  });

  type SubmitSnapshot = {
    actualPrompt: string;
    answerText: string;
    citStatus: 'COMPLETE' | 'NONE' | 'PARTIAL' | 'UNKNOWN';
    citationDecisions: Record<string, CitationDecisionDraft>;
    collectedAt: string;
    comment: string;
    effectiveConfirmAll: boolean;
    idempotencyKey: string;
    isPreviewFresh: boolean;
    missingReason: string;
    parsedUrls: string[];
    preview: ManualPreviewOut | null;
    screenshotBusy: boolean;
    screenshotFileId: string | null;
    subjectDecisions: Record<string, SubjectDecisionDraft>;
    webSearch: 'UNKNOWN' | 'YES' | 'NO';
  };

  // 通过 mutate(snapshot) 传入点击当次渲染的状态快照，避免 TanStack Query useMutation
  // 在被动 useEffect 刷新 observer options 前读到上一帧的 screenshotBusy/screenshotFileId。
  const submitMutation = useMutation({
    mutationFn: async (snapshot: SubmitSnapshot) => {
      if (!csrfToken) throw new Error('缺少 CSRF 令牌');
      if (!snapshot.answerText.trim()) throw new Error('请粘贴模型回答原文');
      if (snapshot.screenshotBusy) {
        throw new Error('截图正在上传或存在未解决的替换失败，请先完成校验或放弃替换');
      }
      if (item.require_screenshot && !snapshot.screenshotFileId) {
        throw new Error('当前采集配置要求上传截图证据，请先上传或粘贴截图');
      }
      const finalUrls = snapshot.parsedUrls;
      const effectiveCitStatus =
        finalUrls.length > 0 && snapshot.citStatus === 'NONE' ? 'COMPLETE' : snapshot.citStatus;
      const needReason = effectiveCitStatus === 'PARTIAL' || effectiveCitStatus === 'UNKNOWN';
      if (needReason && !snapshot.missingReason.trim()) {
        throw new Error('部分可见或未检查引用必须填写原因说明');
      }
      const isoCollected = parseBusinessDateTimeLocalToIso(snapshot.collectedAt);

      const inlineSubjectDecisions: components['schemas']['GeoManualInlineSubjectDecision'][] =
        snapshot.isPreviewFresh && snapshot.preview
          ? snapshot.preview.subjects.map((sub) => {
              const draft = snapshot.subjectDecisions[sub.subject_id];
              const parsedRank =
                draft?.recommendation === 'RECOMMENDED' && draft.rank.trim()
                  ? Number.parseInt(draft.rank.trim(), 10)
                  : null;
              if (
                parsedRank !== null
                && (Number.isNaN(parsedRank) || parsedRank < 1 || parsedRank > 100)
              ) {
                throw new Error(`「${sub.display_name}」的推荐排名必须为 1 到 100 的整数`);
              }
              return {
                subject_id: sub.subject_id,
                mentioned: !draft || draft.mentioned === 'UNKNOWN' ? null : draft.mentioned === 'YES',
                recommendation: draft ? draft.recommendation : sub.recommendation,
                rank: parsedRank,
              };
            })
          : [];

      const inlineCitationDecisions: components['schemas']['GeoManualInlineCitationDecision'][] =
        snapshot.isPreviewFresh && snapshot.preview
          ? snapshot.preview.citation_suggestions.flatMap((c) => {
              if (!c.suggested_article_publication_id || c.suggested_link_status !== 'CANDIDATE') {
                return [];
              }
              const decision = snapshot.citationDecisions[c.normalized_url];
              if (decision === 'CONFIRM' || decision === 'REJECT') {
                return [
                  {
                    normalized_url: c.normalized_url,
                    article_publication_id: c.suggested_article_publication_id,
                    action: decision,
                  },
                ];
              }
              return [];
            })
          : [];

      return submitManualObservation(
        item.run_id,
        {
          expected_draft_revision: expectedDraftRevision,
          answer_text: snapshot.answerText,
          answer_format: initialDraft?.draft.answer_format ?? 'TEXT',
          web_search_observed:
            snapshot.webSearch === 'UNKNOWN' ? null : snapshot.webSearch === 'YES',
          raw_payload_file_id: initialDraft?.draft.raw_payload_file_id ?? undefined,
          screenshot_file_id: snapshot.screenshotFileId,
          citations: finalUrls.map((original_url, idx) => ({
            original_url,
            position: idx + 1,
            extraction_source: 'MANUAL',
          })),
          citation_observation: {
            status: effectiveCitStatus,
            missing_reason: needReason ? snapshot.missingReason.trim() : null,
          },
          collected_at: isoCollected,
          actual_prompt_text: snapshot.actualPrompt.trim() || null,
          inline_review: {
            confirm_all: snapshot.effectiveConfirmAll,
            subject_decisions: inlineSubjectDecisions,
            citation_decisions: inlineCitationDecisions,
            comment: snapshot.comment.trim(),
          },
        },
        snapshot.idempotencyKey,
        csrfToken,
      );
    },
    onSuccess: async (receipt) => {
      setErrorMsg(null);
      setIdempotencyKey(createStableManualIdempotencyKey(item.run_id));
      await onCompleted(receipt.run_status ?? 'NEEDS_REVIEW');
    },
    onError: (err) => setErrorMsg(err instanceof Error ? err.message : '提交人工观测失败'),
  });

  async function copyPrompt() {
    try {
      await navigator.clipboard.writeText(item.prompt_text);
      setCopiedHint(true);
      setTimeout(() => setCopiedHint(false), 2000);
    } catch {
      setCopiedHint(false);
    }
  }

  const submitDisabled =
    submitMutation.isPending || !answerText.trim() || screenshotBusy || missingRequiredScreenshot;

  return (
    <section aria-label="记录一次人工观测" className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-text-primary">记录一次人工观测</h2>
          <p className="text-xs text-text-muted">
            {item.platform_name} · {item.profile_name} · {promptCategoryLabels[item.prompt_category]}
            {item.is_backfill && ` · 历史补录（${item.backfill_source ?? '历史证据'}）`}
          </p>
        </div>
        <Button onClick={onClose} size="sm" type="button" variant="outline">
          <ArrowLeftIcon aria-hidden="true" className="size-3.5" />
          返回清单
        </Button>
      </div>

      {errorMsg && !showFail && <InlineBanner role="alert" tone="danger">{errorMsg}</InlineBanner>}

      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1.65fr)_minmax(20rem,1fr)]">
        <Panel title="问题、回答与现场截图">
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2 text-xs text-text-muted">
              <Badge variant="info">{promptCategoryLabels[item.prompt_category]}</Badge>
              <Badge variant="secondary">{item.platform_name}</Badge>
              {item.plan_name && <span>{item.plan_name}</span>}
            </div>

            <p className="text-lg font-semibold leading-relaxed text-text-primary">
              {item.prompt_text}
            </p>

            <div>
              <Button onClick={copyPrompt} size="sm" type="button" variant="outline">
                <CopyIcon aria-hidden="true" className="size-3.5" />
                {copiedHint ? '已复制问题' : '复制问题'}
              </Button>
            </div>

            <div className="space-y-1.5 border-t border-border-subtle pt-4">
              <label className="block text-xs font-medium text-text-secondary" htmlFor="capture-answer-text">
                实际回答原文 <span className="text-danger">*</span>
              </label>
              <Textarea
                className="min-h-48"
                id="capture-answer-text"
                onChange={(e) => {
                  const next = e.target.value;
                  setAnswerText(next);
                  invalidateConfirmationIfStale(next, citationsText);
                }}
                placeholder="前往平台新建对话查询后，直接把完整回答粘贴到这里…"
                value={answerText}
              />
              <p className="text-[11px] text-text-muted">
                请保留回答原文（系统自动存为不可变文本证据）。没有命中也应如实登记。
              </p>
            </div>

            <DailyChecklistScreenshotField
              csrfToken={csrfToken}
              disabled={submitMutation.isPending}
              onBusyChange={setScreenshotBusy}
              onScreenshotChange={setScreenshotFileId}
              requireScreenshot={item.require_screenshot}
              screenshotFileId={screenshotFileId}
            />

            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-text-secondary" htmlFor="capture-citations">
                引用 URL（每行一条，可由规则预判自动提取）
              </label>
              <Textarea
                className="min-h-20 font-mono text-xs"
                id="capture-citations"
                onChange={(e) => {
                  const next = e.target.value;
                  setCitationsText(next);
                  invalidateConfirmationIfStale(answerText, next);
                }}
                placeholder="https://..."
                value={citationsText}
              />
            </div>

            <div className="space-y-3 border-t border-border-subtle pt-4">
              <label className="flex items-start gap-2 text-xs text-text-secondary">
                <input
                  checked={effectiveConfirmAll}
                  className="mt-0.5 size-4 accent-[var(--interaction-primary)] disabled:cursor-not-allowed disabled:opacity-50"
                  disabled={!isPreviewFresh}
                  onChange={(e) => setConfirmAll(e.target.checked)}
                  type="checkbox"
                />
                <span>
                  <strong className="font-medium text-text-primary">
                    我已核对预判结果并确认本次分析（确认后方可计入领导看板）
                  </strong>
                  <span className="mt-0.5 block text-[11px] text-text-muted">
                    {isPreviewFresh
                      ? '勾选后将以您的核对结果为准；若暂不勾选，记录将保存为“待判断（NEEDS_REVIEW）”。'
                      : '请先点击“自动规则预判”并核对右侧结果，回答或引用变更后需重新预判。'}
                  </span>
                </span>
              </label>

              {missingRequiredScreenshot && (
                <InlineBanner tone="warning">
                  当前采集配置要求上传截图证据，请先完成截图上传与校验后再保存。
                </InlineBanner>
              )}

              <div className="flex flex-wrap items-center justify-end gap-2">
                <Button
                  onClick={() => {
                    setErrorMsg(null);
                    setShowFail(true);
                  }}
                  size="sm"
                  type="button"
                  variant="destructive"
                >
                  <AlertTriangleIcon aria-hidden="true" className="size-3.5" />
                  标记采集异常
                </Button>
                <Button
                  disabled={!answerText.trim() || previewMutation.isPending}
                  onClick={() => previewMutation.mutate({ answerText, parsedUrls })}
                  size="sm"
                  type="button"
                  variant="outline"
                >
                  <SparklesIcon aria-hidden="true" className="size-3.5" />
                  {previewMutation.isPending ? '预判中…' : '自动规则预判'}
                </Button>
                <Button
                  disabled={submitDisabled}
                  onClick={() =>
                    submitMutation.mutate({
                      actualPrompt,
                      answerText,
                      citStatus,
                      citationDecisions,
                      collectedAt,
                      comment,
                      effectiveConfirmAll,
                      idempotencyKey,
                      isPreviewFresh,
                      missingReason,
                      parsedUrls,
                      preview,
                      screenshotBusy,
                      screenshotFileId,
                      subjectDecisions,
                      webSearch,
                    })
                  }
                  type="button"
                >
                  {submitMutation.isPending
                    ? '提交中…'
                    : effectiveConfirmAll
                      ? '确认分析并保存'
                      : '保存为待判断'}
                </Button>
              </div>
            </div>
          </div>
        </Panel>

        <div className="space-y-5">
          <Panel title="采集条件">
            <div className="space-y-3.5">
              <label className="block space-y-1.5 text-xs">
                <span className="font-medium text-text-secondary">
                  实际查询时间（{BUSINESS_TIMEZONE_LABEL}）
                </span>
                <Input
                  aria-label="实际查询时间"
                  onChange={(e) => setCollectedAt(e.target.value)}
                  type="datetime-local"
                  value={collectedAt}
                />
              </label>
              <label className="block space-y-1.5 text-xs">
                <span className="font-medium text-text-secondary">联网/搜索状态</span>
                <select
                  aria-label="联网/搜索状态"
                  className={selectClass}
                  onChange={(e) => setWebSearch(e.target.value as 'UNKNOWN' | 'YES' | 'NO')}
                  value={webSearch}
                >
                  <option value="YES">已联网搜索</option>
                  <option value="NO">未联网</option>
                  <option value="UNKNOWN">无法观察/未知</option>
                </select>
              </label>
              <label className="block space-y-1.5 text-xs">
                <span className="font-medium text-text-secondary">引用观察情况</span>
                <select
                  aria-label="引用观察情况"
                  className={selectClass}
                  onChange={(e) => setCitStatus(e.target.value as typeof citStatus)}
                  value={citStatus}
                >
                  <option value="NONE">已完整检查且无引用</option>
                  <option value="COMPLETE">已完整检查并登记引用 URL</option>
                  <option value="PARTIAL">部分可见（不强制算未引用）</option>
                  <option value="UNKNOWN">未检查（不强制算未引用）</option>
                </select>
              </label>
              {(citStatus === 'PARTIAL' || citStatus === 'UNKNOWN') && (
                <label className="block space-y-1.5 text-xs">
                  <span className="font-medium text-text-secondary">
                    部分可见/未检查原因 <span className="text-danger">*</span>
                  </span>
                  <Input
                    onChange={(e) => setMissingReason(e.target.value)}
                    placeholder="如：手机端折叠未展开来源列表"
                    value={missingReason}
                  />
                </label>
              )}
              <label className="block space-y-1.5 text-xs">
                <span className="font-medium text-text-secondary">实际改问原文（未改问留空）</span>
                <Input
                  onChange={(e) => setActualPrompt(e.target.value)}
                  placeholder="仅实际修改了问题措辞时填写"
                  value={actualPrompt}
                />
              </label>
              <label className="block space-y-1.5 text-xs">
                <span className="font-medium text-text-secondary">可选备注</span>
                <Input
                  onChange={(e) => setComment(e.target.value)}
                  placeholder="补充本次采集现场说明"
                  value={comment}
                />
              </label>
            </div>
          </Panel>

          <DailyChecklistReviewPanel
            citationDecisions={citationDecisions}
            isPreviewFresh={isPreviewFresh}
            onCitationChange={(url, next) =>
              setCitationDecisions((prev) => ({ ...prev, [url]: next }))
            }
            onSubjectChange={(subId, next) =>
              setSubjectDecisions((prev) => ({ ...prev, [subId]: next }))
            }
            preview={preview}
            subjectDecisions={subjectDecisions}
          />
        </div>
      </div>

      <DailyChecklistFailDialog
        csrfToken={csrfToken}
        item={item}
        onFailed={() => onCompleted('FAILED')}
        onOpenChange={setShowFail}
        open={showFail}
      />
    </section>
  );
}
