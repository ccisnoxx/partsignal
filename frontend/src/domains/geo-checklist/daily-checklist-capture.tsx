import { useMutation } from '@tanstack/react-query';
import { AlertTriangleIcon, ArrowLeftIcon, CopyIcon, SparklesIcon } from 'lucide-react';
import { useState } from 'react';

import { InlineBanner } from '@/design-system/feedback/inline-banner';
import { Badge } from '@/design-system/primitives/badge';
import { Button } from '@/design-system/primitives/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/design-system/primitives/dialog';
import { Input } from '@/design-system/primitives/input';
import { Textarea } from '@/design-system/primitives/textarea';
import { KeyValueList, Panel } from '@/design-system/workspace/panel';
import { Timeline } from '@/design-system/workspace/timeline';
import {
  failManualObservation,
  previewManualObservation,
  submitManualObservation,
  type DailyChecklistItem,
  type ManualPreviewOut,
} from './daily-checklist.api';
import {
  linkStatusLabels,
  makeIdempotencyKey,
  manualFailLabels,
  promptCategoryLabels,
  type ManualFailCode,
} from './daily-checklist.model';

type Props = {
  item: DailyChecklistItem;
  csrfToken: string | null;
  onCompleted: () => Promise<void>;
  onClose: () => void;
};

const selectClass =
  'h-9 w-full rounded-[var(--radius-control)] border border-border-default bg-surface-panel px-3 text-[13px] text-text-primary outline-none transition-[color,border-color,box-shadow] duration-150 hover:border-border-strong focus-visible:border-ring focus-visible:ring-[length:var(--focus-ring-width)] focus-visible:ring-ring/50';

export function DailyChecklistCapture({ item, csrfToken, onCompleted, onClose }: Props) {
  const [answerText, setAnswerText] = useState('');
  const [actualPrompt, setActualPrompt] = useState('');
  const [collectedAt, setCollectedAt] = useState(() => new Date().toISOString().slice(0, 16));
  const [webSearch, setWebSearch] = useState<'UNKNOWN' | 'YES' | 'NO'>('YES');
  const [citStatus, setCitStatus] = useState<'COMPLETE' | 'NONE' | 'PARTIAL' | 'UNKNOWN'>('NONE');
  const [missingReason, setMissingReason] = useState('');
  const [citationsText, setCitationsText] = useState('');
  const [confirmAll, setConfirmAll] = useState(true);
  const [comment, setComment] = useState('');
  const [preview, setPreview] = useState<ManualPreviewOut | null>(null);
  const [failCode, setFailCode] = useState<ManualFailCode>('MANUAL_TIMEOUT');
  const [failSummary, setFailSummary] = useState('');
  const [showFail, setShowFail] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [copiedHint, setCopiedHint] = useState(false);

  const parsedUrls = citationsText
    .split(/[\n,]/)
    .map((u) => u.trim())
    .filter((u) => u.startsWith('http://') || u.startsWith('https://'));

  const previewMutation = useMutation({
    mutationFn: async () => {
      if (!csrfToken) throw new Error('缺少 CSRF 令牌');
      return previewManualObservation(
        item.run_id,
        {
          answer_text: answerText,
          citations: parsedUrls.map((original_url) => ({ original_url })),
        },
        csrfToken,
      );
    },
    onSuccess: (data) => {
      setPreview(data);
      if (data.extracted_urls.length > 0 && parsedUrls.length === 0) {
        setCitationsText(data.extracted_urls.join('\n'));
        setCitStatus('COMPLETE');
      }
      setErrorMsg(null);
    },
    onError: (err) => setErrorMsg(err instanceof Error ? err.message : '规则预判失败'),
  });

  const submitMutation = useMutation({
    mutationFn: async () => {
      if (!csrfToken) throw new Error('缺少 CSRF 令牌');
      if (!answerText.trim()) throw new Error('请粘贴模型回答原文');
      const finalUrls =
        parsedUrls.length > 0 ? parsedUrls : (preview?.extracted_urls ?? []);
      const effectiveCitStatus =
        finalUrls.length > 0 && citStatus === 'NONE' ? 'COMPLETE' : citStatus;
      const needReason = effectiveCitStatus === 'PARTIAL' || effectiveCitStatus === 'UNKNOWN';
      if (needReason && !missingReason.trim()) {
        throw new Error('部分可见或未检查引用必须填写原因说明');
      }
      const isoCollected = collectedAt ? new Date(collectedAt).toISOString() : new Date().toISOString();
      return submitManualObservation(
        item.run_id,
        {
          expected_draft_revision: 0,
          answer_text: answerText,
          answer_format: 'TEXT',
          web_search_observed: webSearch === 'UNKNOWN' ? null : webSearch === 'YES',
          citations: finalUrls.map((original_url, idx) => ({
            original_url,
            position: idx + 1,
            extraction_source: 'MANUAL',
          })),
          citation_observation: {
            status: effectiveCitStatus,
            missing_reason: needReason ? missingReason.trim() : null,
          },
          collected_at: isoCollected,
          actual_prompt_text: actualPrompt.trim() || null,
          inline_review: {
            confirm_all: confirmAll,
            subject_decisions: [],
            citation_decisions: [],
            comment: comment.trim(),
          },
        },
        makeIdempotencyKey(item.run_id),
        csrfToken,
      );
    },
    onSuccess: async () => {
      setErrorMsg(null);
      await onCompleted();
    },
    onError: (err) => setErrorMsg(err instanceof Error ? err.message : '提交人工观测失败'),
  });

  const failMutation = useMutation({
    mutationFn: async () => {
      if (!csrfToken) throw new Error('缺少 CSRF 令牌');
      if (!failSummary.trim()) throw new Error('请填写采集异常说明');
      return failManualObservation(
        item.run_id,
        {
          expected_run_revision: item.revision,
          error_code: failCode,
          error_summary: failSummary.trim(),
        },
        csrfToken,
      );
    },
    onSuccess: async () => {
      setShowFail(false);
      setErrorMsg(null);
      await onCompleted();
    },
    onError: (err) => setErrorMsg(err instanceof Error ? err.message : '标记采集异常失败'),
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

  return (
    <section aria-label="记录一次人工观测" className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-text-primary">记录一次人工观测</h2>
          <p className="text-xs text-text-muted">
            {item.platform_name} · {item.profile_name} · {promptCategoryLabels[item.prompt_category]}
          </p>
        </div>
        <Button onClick={onClose} size="sm" type="button" variant="outline">
          <ArrowLeftIcon aria-hidden="true" className="size-3.5" />
          返回清单
        </Button>
      </div>

      {errorMsg && !showFail && <InlineBanner role="alert" tone="danger">{errorMsg}</InlineBanner>}

      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1.72fr)_minmax(19rem,1fr)]">
        <Panel title="问题与原始回答">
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

            <div className="border-t border-border-subtle pt-4 space-y-1.5">
              <label className="block text-xs font-medium text-text-secondary" htmlFor="capture-answer-text">
                实际回答原文 <span className="text-danger">*</span>
              </label>
              <Textarea
                className="min-h-48"
                id="capture-answer-text"
                onChange={(e) => setAnswerText(e.target.value)}
                placeholder="前往平台新建对话查询后，直接把完整回答粘贴到这里…"
                value={answerText}
              />
              <p className="text-[11px] text-text-muted">
                请保留回答原文（系统自动存为文本证据）。没有命中也应如实登记。
              </p>
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-text-secondary" htmlFor="capture-citations">
                引用 URL（每行一条，可由规则预判自动提取）
              </label>
              <Textarea
                className="min-h-20 font-mono text-xs"
                id="capture-citations"
                onChange={(e) => setCitationsText(e.target.value)}
                placeholder="https://..."
                value={citationsText}
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border-subtle pt-4">
              <label className="flex items-center gap-2 text-xs text-text-secondary">
                <input
                  checked={confirmAll}
                  className="size-4 accent-[var(--interaction-primary)]"
                  onChange={(e) => setConfirmAll(e.target.checked)}
                  type="checkbox"
                />
                <span>同屏确认分析结果（无候选待审时立即计入看板）</span>
              </label>
              <div className="flex flex-wrap items-center gap-2">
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
                  onClick={() => previewMutation.mutate()}
                  size="sm"
                  type="button"
                  variant="outline"
                >
                  <SparklesIcon aria-hidden="true" className="size-3.5" />
                  {previewMutation.isPending ? '预判中…' : '自动规则预判'}
                </Button>
                <Button
                  disabled={submitMutation.isPending || !answerText.trim()}
                  onClick={() => submitMutation.mutate()}
                  type="button"
                >
                  {submitMutation.isPending ? '提交中…' : '保存并进入下一条'}
                </Button>
              </div>
            </div>
          </div>
        </Panel>

        <div className="space-y-5">
          <Panel title="采集条件">
            <div className="space-y-3.5">
              <label className="block space-y-1.5 text-xs">
                <span className="font-medium text-text-secondary">实际查询时间</span>
                <Input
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

          <Panel title="预判结果 · 请人工确认">
            {preview ? (
              <div className="space-y-4">
                <KeyValueList
                  items={preview.subjects.map((sub) => ({
                    key: sub.subject_id,
                    label: sub.display_name,
                    value: (
                      <div className="flex flex-wrap gap-1.5">
                        <Badge variant={sub.mentioned ? 'success' : 'secondary'}>
                          {sub.mentioned ? `提及 ${sub.mention_count} 次` : '未提及'}
                        </Badge>
                        {sub.recommendation === 'RECOMMENDED' && (
                          <Badge variant="info">明确推荐</Badge>
                        )}
                      </div>
                    ),
                  }))}
                />
                {preview.citation_suggestions.length > 0 && (
                  <div className="space-y-2 border-t border-border-subtle pt-3">
                    <p className="text-xs font-medium text-text-secondary">引用归因建议</p>
                    <ul className="space-y-1.5 text-xs">
                      {preview.citation_suggestions.map((c) => (
                        <li
                          className="space-y-1 rounded-[var(--radius-control)] border border-border-subtle bg-surface-raised/60 p-2.5"
                          key={c.normalized_url}
                        >
                          <p className="truncate font-mono text-[11px] text-text-muted">{c.original_url}</p>
                          {c.suggested_link_status ? (
                            <Badge variant={c.suggested_link_status === 'AUTO_EXACT' ? 'success' : 'warning'}>
                              {linkStatusLabels[c.suggested_link_status]} · {c.suggested_publication_title}
                            </Badge>
                          ) : (
                            <span className="text-[11px] text-text-muted">未匹配我方发布台账</span>
                          )}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            ) : (
              <p className="text-xs leading-relaxed text-text-muted">
                粘贴回答原文后，可点击“自动规则预判”自动识别品牌/产品别名提及与发布台账 URL 匹配。
              </p>
            )}
            <InlineBanner className="mt-4" tone="neutral">
              规则预判仅用于辅助。本次保存以人工确认的结果为准。
            </InlineBanner>
          </Panel>
        </div>
      </div>

      <Dialog onOpenChange={setShowFail} open={showFail}>
        <DialogContent className="sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>记录采集异常</DialogTitle>
            <DialogDescription>采集失败不等同于产品未被提及，系统将单独记录失败原因。</DialogDescription>
          </DialogHeader>
          {errorMsg && <InlineBanner role="alert" tone="danger">{errorMsg}</InlineBanner>}
          <div className="grid gap-5 md:grid-cols-[minmax(0,1.4fr)_minmax(14rem,1fr)]">
            <div className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="space-y-1.5 text-xs">
                  <span className="font-medium text-text-secondary">平台</span>
                  <Input readOnly value={`${item.platform_name} · ${item.profile_name}`} />
                </label>
                <label className="space-y-1.5 text-xs">
                  <span className="font-medium text-text-secondary">异常类型</span>
                  <select
                    aria-label="异常类型"
                    className={selectClass}
                    onChange={(e) => setFailCode(e.target.value as ManualFailCode)}
                    value={failCode}
                  >
                    {Object.entries(manualFailLabels).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <label className="block space-y-1.5 text-xs">
                <span className="font-medium text-text-secondary">原问题</span>
                <Textarea className="min-h-16" readOnly value={item.prompt_text} />
              </label>
              <label className="block space-y-1.5 text-xs">
                <span className="font-medium text-text-secondary">
                  原因与现场备注 <span className="text-danger">*</span>
                </span>
                <Textarea
                  className="min-h-24"
                  onChange={(e) => setFailSummary(e.target.value)}
                  placeholder="记录异常原因（独立统计，不伪装为未命中）"
                  value={failSummary}
                />
              </label>
            </div>

            <Panel className="bg-surface-raised/50 shadow-none" title="统计处理">
              <InlineBanner className="mb-4" tone="warning">
                该记录不会作为“未提及”或“未引用”进入有效分母。
              </InlineBanner>
              <Timeline
                items={[
                  { id: 'keep', title: '保留异常原因', description: '用于跟踪日常采样完成情况与平台稳定性。' },
                  { id: 'retry', title: '重新安排采样', description: '后续新的查询将保存为独立观测记录。' },
                ]}
              />
            </Panel>
          </div>
          <DialogFooter>
            <Button onClick={() => setShowFail(false)} type="button" variant="outline">
              取消
            </Button>
            <Button
              disabled={failMutation.isPending}
              onClick={() => failMutation.mutate()}
              type="button"
              variant="destructive"
            >
              {failMutation.isPending ? '保存中…' : '确认标记失败'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
