import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';

import { MarkdownEditor } from '@/design-system/editor/markdown-editor';
import { InlineBanner } from '@/design-system/feedback/inline-banner';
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

export function ArticleEditPanel({
  article,
  csrfToken,
  onCancel,
  onReloadCanonical,
  onSaved,
}: ArticleEditPanelProps) {
  const queryClient = useQueryClient();
  const [baseRevision, setBaseRevision] = useState(article.revision);
  const [title, setTitle] = useState(article.title);
  const [summary, setSummary] = useState(article.summary);
  const [bodyMarkdown, setBodyMarkdown] = useState(article.body_markdown);
  const [keywordsText, setKeywordsText] = useState(article.target_keywords.join(', '));
  const [status, setStatus] = useState<ArticleStatus>(article.status);
  const [changeSummary, setChangeSummary] = useState('');
  const [conflictMessage, setConflictMessage] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);

  const isDirty = (
    title !== article.title
    || summary !== article.summary
    || bodyMarkdown !== article.body_markdown
    || keywordsText !== article.target_keywords.join(', ')
    || status !== article.status
  );

  const saveMutation = useMutation({
    mutationFn: async () => {
      if (!csrfToken) throw new Error('缺少会话 CSRF 令牌，无法保存修订');
      if (!title.trim()) throw new Error('文章标题不能为空');
      if (!bodyMarkdown.trim()) throw new Error('文章正文 Markdown 不能为空');
      return updateArticle(
        article.id,
        {
          expected_revision: baseRevision,
          title: title.trim(),
          summary: summary.trim(),
          body_markdown: bodyMarkdown,
          target_keywords: splitKeywords(keywordsText),
          status,
          change_summary: changeSummary.trim() || '正文与元数据修订',
        },
        csrfToken,
      );
    },
    onSuccess: async (updated) => {
      setConflictMessage(null);
      setSaveError(null);
      queryClient.setQueryData(articleKeys.detail(article.id), updated);
      await queryClient.invalidateQueries({ queryKey: articleKeys.lists() });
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
    const latest = await onReloadCanonical();
    if (!latest) return;
    setBaseRevision(latest.revision);
    setTitle(latest.title);
    setSummary(latest.summary);
    setBodyMarkdown(latest.body_markdown);
    setKeywordsText(latest.target_keywords.join(', '));
    setStatus(latest.status);
    setConflictMessage(null);
    setSaveError(null);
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
            onClick={() => saveMutation.mutate()}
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

        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block space-y-1.5 text-[13px] sm:col-span-2">
            <span className="font-medium text-text-primary">文章标题 *</span>
            <Input
              aria-label="编辑文章标题"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          </label>

          <label className="block space-y-1.5 text-[13px] sm:col-span-2">
            <span className="font-medium text-text-primary">文章摘要</span>
            <Input
              aria-label="编辑文章摘要"
              placeholder="简要概括核心结论与适用场景"
              value={summary}
              onChange={(e) => setSummary(e.target.value)}
            />
          </label>

          <label className="block space-y-1.5 text-[13px]">
            <span className="font-medium text-text-primary">目标关键词（逗号分隔）</span>
            <Input
              aria-label="编辑目标关键词"
              placeholder="例如：低功耗运放, 工业控制"
              value={keywordsText}
              onChange={(e) => setKeywordsText(e.target.value)}
            />
          </label>

          <label className="block space-y-1.5 text-[13px]">
            <span className="font-medium text-text-primary">文章状态</span>
            <select
              aria-label="编辑文章状态"
              className="h-9 w-full rounded-[var(--radius-control)] border border-border-default bg-surface-panel px-3 text-[13px] text-text-primary"
              value={status}
              onChange={(e) => setStatus(e.target.value as ArticleStatus)}
            >
              {(Object.entries(articleStatusLabels) as [ArticleStatus, string][]).map(([key, label]) => (
                <option key={key} value={key}>{label}</option>
              ))}
            </select>
          </label>

          <label className="block space-y-1.5 text-[13px] sm:col-span-2">
            <span className="font-medium text-text-primary">本次修订说明（写入修订历史）</span>
            <Input
              aria-label="修订说明"
              placeholder="例如：补充 24V 工业采样温漂对比段落"
              value={changeSummary}
              onChange={(e) => setChangeSummary(e.target.value)}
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
          onChange={setBodyMarkdown}
          revision={baseRevision}
          value={bodyMarkdown}
        />
      </div>
    </Panel>
  );
}
