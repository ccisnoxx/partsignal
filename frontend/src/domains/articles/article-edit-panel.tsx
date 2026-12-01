import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';

import { MarkdownEditor } from '@/design-system/editor/markdown-editor';
import { InlineBanner } from '@/design-system/feedback/inline-banner';
import {
  fingerprintDraftSnapshot,
  hasDraftDivergedFromSnapshot,
} from '@/design-system/forms/submitted-snapshot';
import { Button } from '@/design-system/primitives/button';
import { Input } from '@/design-system/primitives/input';
import { Panel } from '@/design-system/workspace/panel';
import {
  articleKeys,
  updateArticle,
  type ArticleDetail,
} from './articles.api';
import {
  articleStatusLabels,
  isArticleRevisionConflict,
  splitKeywords,
  type ArticleStatus,
} from './articles.model';

type ArticleEditPanelProps = {
  article: ArticleDetail;
  csrfToken: string | null;
  onCancel: () => void;
  onReloadCanonical: () => Promise<ArticleDetail | undefined>;
  onSaved: (updated: ArticleDetail) => void;
};

type DraftSnapshot = {
  title: string;
  summary: string;
  bodyMarkdown: string;
  keywordsText: string;
  status: ArticleStatus;
  changeSummary: string;
};

export function ArticleEditPanel({
  article,
  csrfToken,
  onCancel,
  onReloadCanonical,
  onSaved,
}: ArticleEditPanelProps) {
  const queryClient = useQueryClient();
  const [committedArticle, setCommittedArticle] = useState(article);
  const [baseRevision, setBaseRevision] = useState(article.revision);
  const [title, setTitle] = useState(article.title);
  const [summary, setSummary] = useState(article.summary);
  const [bodyMarkdown, setBodyMarkdown] = useState(article.body_markdown);
  const [keywordsText, setKeywordsText] = useState(article.target_keywords.join(', '));
  const [status, setStatus] = useState<ArticleStatus>(article.status);
  const [changeSummary, setChangeSummary] = useState('');
  const [conflictMessage, setConflictMessage] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [pendingContinuationNotice, setPendingContinuationNotice] = useState<string | null>(null);

  // 实时跟踪最新编辑草稿（仅在事件回调中更新），防止慢请求返回时误关编辑器丢弃保存期间的新增输入。
  const latestDraftRef = useRef<DraftSnapshot>({
    title: article.title,
    summary: article.summary,
    bodyMarkdown: article.body_markdown,
    keywordsText: article.target_keywords.join(', '),
    status: article.status,
    changeSummary: '',
  });

  function setDraftTitle(next: string) {
    latestDraftRef.current = { ...latestDraftRef.current, title: next };
    setTitle(next);
  }
  function setDraftSummary(next: string) {
    latestDraftRef.current = { ...latestDraftRef.current, summary: next };
    setSummary(next);
  }
  function setDraftBodyMarkdown(next: string) {
    latestDraftRef.current = { ...latestDraftRef.current, bodyMarkdown: next };
    setBodyMarkdown(next);
  }
  function setDraftKeywordsText(next: string) {
    latestDraftRef.current = { ...latestDraftRef.current, keywordsText: next };
    setKeywordsText(next);
  }
  function setDraftStatus(next: ArticleStatus) {
    latestDraftRef.current = { ...latestDraftRef.current, status: next };
    setStatus(next);
  }
  function setDraftChangeSummary(next: string) {
    latestDraftRef.current = { ...latestDraftRef.current, changeSummary: next };
    setChangeSummary(next);
  }

  const isDirty = (
    title !== committedArticle.title
    || summary !== committedArticle.summary
    || bodyMarkdown !== committedArticle.body_markdown
    || keywordsText !== committedArticle.target_keywords.join(', ')
    || status !== committedArticle.status
    || changeSummary.trim().length > 0
  );

  const saveMutation = useMutation({
    mutationFn: async (snapshot: DraftSnapshot) => {
      if (!csrfToken) throw new Error('缺少会话 CSRF 令牌，无法保存修订');
      if (!snapshot.title.trim()) throw new Error('文章标题不能为空');
      if (!snapshot.bodyMarkdown.trim()) throw new Error('文章正文 Markdown 不能为空');
      const submittedFingerprint = fingerprintDraftSnapshot(snapshot);
      const updated = await updateArticle(
        article.id,
        {
          expected_revision: baseRevision,
          title: snapshot.title.trim(),
          summary: snapshot.summary.trim(),
          body_markdown: snapshot.bodyMarkdown,
          target_keywords: splitKeywords(snapshot.keywordsText),
          status: snapshot.status,
          change_summary: snapshot.changeSummary.trim() || '正文与元数据修订',
        },
        csrfToken,
      );
      return {
        updated,
        submittedFingerprint,
        submittedChangeSummary: snapshot.changeSummary,
      };
    },
    onSuccess: async ({ updated, submittedFingerprint, submittedChangeSummary }) => {
      setConflictMessage(null);
      setSaveError(null);
      setCommittedArticle(updated);
      setBaseRevision(updated.revision);

      const latestBeforeClear = latestDraftRef.current;
      const hadPendingEditsBeforeAwait = hasDraftDivergedFromSnapshot(
        latestBeforeClear,
        submittedFingerprint,
      );
      if (latestBeforeClear.changeSummary === submittedChangeSummary) {
        setDraftChangeSummary('');
      }
      const fingerprintAfterClear = fingerprintDraftSnapshot(latestDraftRef.current);

      queryClient.setQueryData(articleKeys.detail(article.id), updated);
      await queryClient.invalidateQueries({ queryKey: articleKeys.lists() });

      const editedDuringInvalidate = hasDraftDivergedFromSnapshot(
        latestDraftRef.current,
        fingerprintAfterClear,
      );
      if (hadPendingEditsBeforeAwait || editedDuringInvalidate) {
        // 保存期间或列表刷新等待期间用户继续输入：推进基准 revision 并保持编辑态，绝不覆盖或清空新内容。
        setPendingContinuationNotice(
          `上一版已保存（v${updated.current_revision}，Revision ${updated.revision}），当前仍有未保存的新修改，可继续编辑或再次保存。`,
        );
        return;
      }

      setPendingContinuationNotice(null);
      onSaved(updated);
    },
    onError: (err) => {
      if (isArticleRevisionConflict(err)) {
        // Preserve local edits on 409 conflict so operator never loses work.
        setConflictMessage(err instanceof Error ? err.message : '服务端已有新版本，当前编辑内容已保留');
        setSaveError(null);
        return;
      }
      setSaveError(err instanceof Error ? err.message : '保存文章修订失败');
    },
  });

  async function handleReloadLatest() {
    try {
      const latest = await onReloadCanonical();
      if (!latest) return;
      const nextKeywords = latest.target_keywords.join(', ');
      latestDraftRef.current = {
        title: latest.title,
        summary: latest.summary,
        bodyMarkdown: latest.body_markdown,
        keywordsText: nextKeywords,
        status: latest.status,
        changeSummary: latestDraftRef.current.changeSummary,
      };
      setCommittedArticle(latest);
      setBaseRevision(latest.revision);
      setTitle(latest.title);
      setSummary(latest.summary);
      setBodyMarkdown(latest.body_markdown);
      setKeywordsText(nextKeywords);
      setStatus(latest.status);
      setConflictMessage(null);
      setSaveError(null);
      setPendingContinuationNotice(null);
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : '重新加载最新版本失败，已保留当前本地草稿');
    }
  }

  return (
    <Panel
      action={(
        <div className="flex flex-wrap gap-2">
          <Button
            disabled={saveMutation.isPending}
            size="sm"
            type="button"
            variant="outline"
            onClick={onCancel}
          >
            取消编辑
          </Button>
          <Button
            disabled={saveMutation.isPending}
            size="sm"
            type="button"
            onClick={() =>
              saveMutation.mutate({
                title,
                summary,
                bodyMarkdown,
                keywordsText,
                status,
                changeSummary,
              })
            }
          >
            {saveMutation.isPending ? '保存修订中…' : '保存新修订'}
          </Button>
        </div>
      )}
      description="每次保存均校验 expected_revision 并写入不可变修订历史；Markdown 为正文唯一可编辑来源。"
      title={`编辑正文与元数据（基于 Revision ${baseRevision}）`}
    >
      <div className="space-y-4">
        {saveError && (
          <InlineBanner role="alert" tone="danger">
            {saveError}
          </InlineBanner>
        )}
        {pendingContinuationNotice && (
          <InlineBanner role="status" tone="info">
            {pendingContinuationNotice}
          </InlineBanner>
        )}

        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block space-y-1.5 text-[13px] sm:col-span-2">
            <span className="font-medium text-text-primary">文章标题 *</span>
            <Input
              aria-label="编辑文章标题"
              value={title}
              onChange={(e) => setDraftTitle(e.target.value)}
            />
          </label>

          <label className="block space-y-1.5 text-[13px] sm:col-span-2">
            <span className="font-medium text-text-primary">文章摘要</span>
            <Input
              aria-label="编辑文章摘要"
              placeholder="简要概括核心结论与适用场景"
              value={summary}
              onChange={(e) => setDraftSummary(e.target.value)}
            />
          </label>

          <label className="block space-y-1.5 text-[13px]">
            <span className="font-medium text-text-primary">目标关键词（逗号分隔）</span>
            <Input
              aria-label="编辑目标关键词"
              placeholder="例如：低功耗运放, 工业控制"
              value={keywordsText}
              onChange={(e) => setDraftKeywordsText(e.target.value)}
            />
          </label>

          <label className="block space-y-1.5 text-[13px]">
            <span className="font-medium text-text-primary">文章状态</span>
            <select
              aria-label="编辑文章状态"
              className="h-9 w-full rounded-[var(--radius-control)] border border-border-default bg-surface-panel px-3 text-[13px] text-text-primary"
              value={status}
              onChange={(e) => setDraftStatus(e.target.value as ArticleStatus)}
            >
              {(Object.entries(articleStatusLabels) as [ArticleStatus, string][]).map(([key, label]) => (
                <option
                  disabled={
                    key === 'PUBLISHED'
                    && !(article.has_active_publication ?? article.publication_count > 0)
                    && article.status !== 'PUBLISHED'
                  }
                  key={key}
                  value={key}
                >
                  {label}
                </option>
              ))}
            </select>
          </label>

          <label className="block space-y-1.5 text-[13px] sm:col-span-2">
            <span className="font-medium text-text-primary">本次修订说明（写入修订历史）</span>
            <Input
              aria-label="修订说明"
              placeholder="例如：补充 24V 工业采样温漂对比段落"
              value={changeSummary}
              onChange={(e) => setDraftChangeSummary(e.target.value)}
            />
          </label>
        </div>

        <MarkdownEditor
          ariaLabel="文章正文 Markdown 编辑器"
          conflict={
            conflictMessage
              ? { message: conflictMessage, onReload: () => void handleReloadLatest() }
              : undefined
          }
          defaultMode="edit"
          dirty={isDirty}
          onChange={setDraftBodyMarkdown}
          revision={baseRevision}
          value={bodyMarkdown}
        />
      </div>
    </Panel>
  );
}
