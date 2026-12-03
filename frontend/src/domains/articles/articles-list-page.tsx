import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { CopyIcon, PlusIcon, RotateCcwIcon, SearchIcon, SparklesIcon, XIcon } from 'lucide-react';
import { useState } from 'react';

import { TablePagination } from '@/design-system/data-table/table-pagination';
import { pageEyebrows } from '@/shared/ui-copy';
import { RingProgress } from '@/design-system/data-viz/precision-charts';
import { InlineBanner } from '@/design-system/feedback/inline-banner';
import { PageHeader } from '@/design-system/layout/page-header';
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/design-system/primitives/select';
import { Skeleton } from '@/design-system/primitives/skeleton';
import { Textarea } from '@/design-system/primitives/textarea';
import { EmptyState, MetricStrip, MetricStripItem, Panel } from '@/design-system/workspace/panel';
import { cn } from '@/shared/lib/utils';
import { ArticleGenerateDialog } from './article-generate-dialog';
import { ArticleProductSelect } from './article-product-select';
import {
  articleKeys,
  articlesListQueryOptions,
  buildProductPromptCopyBundle,
  createArticle,
  type ArticleDetail,
  type ArticlesFilterParams,
} from './articles.api';
import {
  articleStatusLabels,
  articleStatusTones,
  originLabels,
  originTones,
  splitKeywords,
  type ArticleOriginType,
  type ArticleStatus,
} from './articles.model';

type Props = {
  csrfToken: string | null;
  canOperate: boolean;
  onArticleCreated?: (articleId: string) => void;
};

const statusTabs: { value: '' | ArticleStatus; label: string }[] = [
  { value: '', label: '全部文章' },
  { value: 'DRAFT', label: '草稿' },
  { value: 'READY', label: '可发布' },
  { value: 'PUBLISHED', label: '已发布' },
  { value: 'ARCHIVED', label: '已归档' },
];

export function ArticlesListPage({
  csrfToken,
  canOperate,
  onArticleCreated,
}: Props) {
  const queryClient = useQueryClient();
  const [filters, setFilters] = useState<ArticlesFilterParams>({ page: 1, page_size: 20 });
  const [pasteOpen, setPasteOpen] = useState(false);
  const [copyOpen, setCopyOpen] = useState(false);
  const [generateOpen, setGenerateOpen] = useState(false);
  const [createdBanner, setCreatedBanner] = useState<ArticleDetail | null>(null);
  const [filterResetSeq, setFilterResetSeq] = useState(0);

  const listQuery = useQuery(articlesListQueryOptions(filters));

  const [productId, setProductId] = useState('');
  const [title, setTitle] = useState('');
  const [summary, setSummary] = useState('');
  const [bodyMarkdown, setBodyMarkdown] = useState('');
  const [keywordsText, setKeywordsText] = useState('');
  const [originType, setOriginType] = useState<ArticleOriginType>('EXTERNAL_AI');
  const [externalModelName, setExternalModelName] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  const [copyProductId, setCopyProductId] = useState('');
  const [copyGoal, setCopyGoal] = useState('');
  const [copyAudience, setCopyAudience] = useState('');
  const [copyQuestion, setCopyQuestion] = useState('');
  const [copiedText, setCopiedText] = useState<string | null>(null);
  const [copyError, setCopyError] = useState<string | null>(null);
  const [copyStatus, setCopyStatus] = useState<string | null>(null);

  const createMutation = useMutation({
    mutationFn: async () => {
      if (!csrfToken) throw new Error('缺少会话 CSRF 令牌');
      if (!productId) throw new Error('请选择关联产品');
      if (!title.trim()) throw new Error('请填写文章标题');
      if (!bodyMarkdown.trim()) throw new Error('请粘贴或填写正文 Markdown');
      return createArticle(
        {
          product_id: productId,
          title: title.trim(),
          summary: summary.trim(),
          body_markdown: bodyMarkdown,
          target_keywords: splitKeywords(keywordsText),
          origin_type: originType,
          external_model_name: originType === 'EXTERNAL_AI' ? externalModelName.trim() || null : null,
          status: 'DRAFT',
          change_summary: '初始录入',
        },
        csrfToken,
      );
    },
    onSuccess: async (created) => {
      await queryClient.invalidateQueries({ queryKey: articleKeys.lists() });
      setPasteOpen(false);
      setProductId('');
      setTitle('');
      setSummary('');
      setBodyMarkdown('');
      setKeywordsText('');
      setExternalModelName('');
      setFormError(null);
      setCreatedBanner(created);
    },
    onError: (err) => setFormError(err instanceof Error ? err.message : '录入失败'),
  });

  const bundleMutation = useMutation({
    mutationFn: async () => {
      if (!csrfToken) throw new Error('缺少会话 CSRF 令牌');
      if (!copyProductId) throw new Error('请选择产品');
      return buildProductPromptCopyBundle(
        copyProductId,
        {
          writing_goal: copyGoal.trim(),
          target_audience: copyAudience.trim(),
          target_question: copyQuestion.trim(),
        },
        csrfToken,
      );
    },
    onSuccess: async (data) => {
      setCopiedText(data.combined_copy_text);
      setCopyError(null);
      try {
        await navigator.clipboard.writeText(data.combined_copy_text);
        setCopyStatus('已复制到剪贴板，可直接粘贴至外部 AI');
      } catch {
        setCopyStatus('已生成组合文本，请手动复制下方内容');
      }
    },
    onError: (err) => {
      setCopyError(err instanceof Error ? err.message : '生成复制包失败');
      setCopiedText(null);
    },
  });

  const items = listQuery.data?.items ?? [];
  const total = listQuery.data?.total ?? 0;
  const page = filters.page ?? 1;
  const pageSize = filters.page_size ?? 20;
  const pageCount = Math.max(1, Math.ceil(total / pageSize));

  const pagePublishedCount = items.filter((item) => item.status === 'PUBLISHED').length;
  const pageReadyCount = items.filter((item) => item.status === 'READY').length;
  const pagePubUrlSum = items.reduce((acc, item) => acc + item.publication_count, 0);
  const pageVerifiedSum = items.reduce((acc, item) => acc + item.verified_publication_count, 0);
  const pageSystemAiCount = items.filter((item) => item.origin_type === 'SYSTEM_AI').length;
  const pageExternalAiCount = items.filter((item) => item.origin_type === 'EXTERNAL_AI').length;

  const originFilterItems = [
    { value: 'ALL', label: '全部来源' },
    ...(Object.entries(originLabels) as [ArticleOriginType, string][]).map(([value, label]) => ({
      value,
      label,
    })),
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow={pageEyebrows.articles}
        title="文章库"
        description="统一管理外部粘贴文章与系统 AI 草稿；一篇文章可登记多个平台发布 URL，并明确区分已人工登记与已核验通过。"
        actions={
          canOperate ? (
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="ghost"
                onClick={() => {
                  setCopyError(null);
                  setCopyStatus(null);
                  setCopyOpen(true);
                }}
              >
                <CopyIcon aria-hidden="true" className="size-4" />
                一键复制提示词与产品资料
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={() => setGenerateOpen(true)}
              >
                <SparklesIcon aria-hidden="true" className="size-4" />
                系统 AI 生成草稿
              </Button>
              <Button
                type="button"
                onClick={() => {
                  setFormError(null);
                  setPasteOpen(true);
                }}
              >
                <PlusIcon aria-hidden="true" className="size-4" />
                粘贴 / 录入文章
              </Button>
            </div>
          ) : undefined
        }
      />

      {createdBanner && (
        <InlineBanner
          actions={(
            <div className="flex items-center gap-2">
              <Link
                className="text-xs font-medium text-primary hover:underline"
                params={{ articleId: createdBanner.id }}
                to="/articles/$articleId"
              >
                打开文章详情
              </Link>
              <Button size="xs" type="button" variant="ghost" onClick={() => setCreatedBanner(null)}>
                关闭
              </Button>
            </div>
          )}
          role="status"
          tone="success"
        >
          已保存文章草稿「{createdBanner.title}」（{originLabels[createdBanner.origin_type]}，当前版本 v{createdBanner.current_revision}）。
        </InlineBanner>
      )}

      <MetricStrip columns={4}>
        <MetricStripItem
          accent="primary"
          label="筛选结果文章数"
          subline={`第 ${page} / ${pageCount} 页 · 每页 ${pageSize} 条`}
          value={total}
        />
        <MetricStripItem
          label="当前页已发布"
          subline={`可发布 ${pageReadyCount} 篇 · 本页共 ${items.length} 篇`}
          value={pagePublishedCount}
        />
        <MetricStripItem
          accent="success"
          label="当前页登记 URL"
          subline={`已核验通过 ${pageVerifiedSum} 条（登记 ≠ 核验）`}
          value={pagePubUrlSum}
          visual={
            <RingProgress
              centerLabel={
                <span className="font-mono text-[10px] font-semibold tabular-nums text-text-secondary">
                  {pagePubUrlSum > 0 ? `${Math.round((pageVerifiedSum / pagePubUrlSum) * 100)}%` : '—'}
                </span>
              }
              size={44}
              strokeWidth={4}
              tone="success"
              value={pagePubUrlSum > 0 ? pageVerifiedSum / pagePubUrlSum : null}
            />
          }
        />
        <MetricStripItem
          label="当前页来源构成"
          subline={`外部 AI ${pageExternalAiCount} · 系统 AI ${pageSystemAiCount}`}
          value={
            <>
              {items.length}
              <span className="ml-1 text-base font-normal text-text-secondary">篇</span>
            </>
          }
        />
      </MetricStrip>

      <Panel flush>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border-subtle bg-surface-raised/45 px-5 pt-2 sm:px-6">
          <div aria-label="按文章状态切换" className="flex flex-wrap gap-5" role="tablist">
            {statusTabs.map((tab) => {
              const active = (filters.status ?? '') === tab.value;
              return (
                <button
                  key={tab.value || 'ALL'}
                  aria-selected={active}
                  className={cn(
                    'relative pb-3 text-[13px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50',
                    active
                      ? 'font-semibold text-primary after:absolute after:inset-x-0 after:bottom-0 after:h-[2px] after:bg-primary'
                      : 'text-text-muted hover:text-text-primary',
                  )}
                  role="tab"
                  type="button"
                  onClick={() => setFilters((prev) => ({
                    ...prev,
                    status: (tab.value || undefined) as ArticleStatus | undefined,
                    page: 1,
                  }))}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
          <div className="pb-2.5 font-mono text-[11.5px] text-text-muted tabular-nums">
            共 {total} 篇匹配文章
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3 border-b border-border-subtle bg-surface-panel px-5 py-3.5 sm:px-6">
          <div className="relative w-full sm:max-w-xs">
            <SearchIcon
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-text-tertiary"
            />
            <Input
              aria-label="搜索文章标题"
              className="pr-8 pl-9"
              placeholder="搜索标题或摘要…"
              value={filters.q ?? ''}
              onChange={(e) => setFilters((prev) => ({ ...prev, q: e.target.value || undefined, page: 1 }))}
            />
            {filters.q && (
              <button
                aria-label="清空文章搜索词"
                className="absolute top-1/2 right-2.5 -translate-y-1/2 rounded p-0.5 text-text-tertiary hover:bg-surface-raised hover:text-text-primary"
                onClick={() => setFilters((prev) => ({ ...prev, q: undefined, page: 1 }))}
                type="button"
              >
                <XIcon aria-hidden="true" className="size-3.5" />
              </button>
            )}
          </div>
          <ArticleProductSelect
            ariaLabel="按产品筛选"
            compact
            emptyOptionLabel="全部产品"
            key={filterResetSeq}
            searchAriaLabel="搜索筛选产品"
            value={filters.product_id ?? ''}
            onChange={(nextId) =>
              setFilters((prev) => ({
                ...prev,
                product_id: nextId || undefined,
                page: 1,
              }))
            }
          />
          <Select
            items={originFilterItems}
            onValueChange={(next) =>
              setFilters((prev) => ({
                ...prev,
                origin_type:
                  !next || next === 'ALL' ? undefined : (next as ArticleOriginType),
                page: 1,
              }))
            }
            value={filters.origin_type ?? 'ALL'}
          >
            <SelectTrigger aria-label="按来源筛选" className="min-w-[8rem]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {originFilterItems.map((item) => (
                <SelectItem key={item.value} value={item.value}>
                  {item.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {(filters.q || filters.origin_type || filters.status || filters.product_id) && (
            <Button
              size="sm"
              type="button"
              variant="ghost"
              onClick={() => {
                setFilters({ page: 1, page_size: pageSize });
                setFilterResetSeq((prev) => prev + 1);
              }}
            >
              <RotateCcwIcon aria-hidden="true" className="size-3.5" />
              重置筛选
            </Button>
          )}
        </div>

        {listQuery.isError && (
          <div className="p-5">
            <InlineBanner role="alert" tone="danger">
              {listQuery.error instanceof Error ? listQuery.error.message : '加载文章列表失败'}
            </InlineBanner>
          </div>
        )}

        <div className="overflow-x-auto">
          <table className="ps-table w-full text-left">
            <thead>
              <tr>
                <th>文章标题</th>
                <th>关联产品</th>
                <th>来源</th>
                <th>状态</th>
                <th>发布 URL 数</th>
                <th>维护人</th>
                <th>更新时间</th>
              </tr>
            </thead>
            <tbody>
              {listQuery.isLoading ? (
                Array.from({ length: 4 }, (_, i) => (
                  <tr aria-busy="true" key={`article-skel-${i}`}>
                    <td colSpan={7}>
                      <Skeleton className="h-9 w-full rounded-[var(--radius-control)]" />
                    </td>
                  </tr>
                ))
              ) : items.length === 0 ? (
                <tr>
                  <td colSpan={7}>
                    <EmptyState
                      className="py-12"
                      description="暂无文章记录，可直接粘贴外部 AI / 人工稿件，或使用系统 AI 生成草稿。"
                      title="暂无匹配文章"
                    />
                  </td>
                </tr>
              ) : items.map((art) => (
                <tr key={art.id}>
                  <td className="max-w-md">
                    <Link
                      className="font-medium text-text-primary transition-colors hover:text-primary hover:underline"
                      params={{ articleId: art.id }}
                      to="/articles/$articleId"
                    >
                      {art.title}
                    </Link>
                    {art.summary && (
                      <p className="mt-0.5 line-clamp-1 text-xs text-text-muted">{art.summary}</p>
                    )}
                  </td>
                  <td className="whitespace-nowrap text-text-secondary">{art.product_label}</td>
                  <td>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge variant={originTones[art.origin_type]}>{originLabels[art.origin_type]}</Badge>
                      {art.external_model_name && (
                        <span className="rounded border border-border-subtle bg-surface-raised/80 px-1.5 py-0.5 font-mono text-[11px] text-text-secondary">
                          {art.external_model_name}
                        </span>
                      )}
                    </div>
                  </td>
                  <td>
                    <Badge dot variant={articleStatusTones[art.status]}>
                      {articleStatusLabels[art.status]}
                    </Badge>
                  </td>
                  <td className="whitespace-nowrap tabular-nums">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-mono font-medium text-text-primary">{art.publication_count} 条</span>
                      {art.verified_publication_count > 0 ? (
                        <Badge dot variant="success">
                          已核验 {art.verified_publication_count}
                        </Badge>
                      ) : art.publication_count > 0 ? (
                        <span className="text-[11px] text-text-muted">待核验</span>
                      ) : null}
                      {(art.removed_publication_count ?? 0) > 0 && (
                        <span className="text-[11px] text-text-muted">
                          已移除 {art.removed_publication_count}
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="whitespace-nowrap text-text-secondary">{art.owner_name || '—'}</td>
                  <td className="whitespace-nowrap font-mono text-xs text-text-muted tabular-nums">
                    {new Date(art.updated_at).toLocaleDateString('zh-CN')}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {!listQuery.isLoading && !listQuery.isError && total > 0 && (
          <TablePagination
            flush
            onPageIndexChange={(idx) => setFilters((prev) => ({ ...prev, page: idx + 1 }))}
            onPageSizeChange={(nextSize) => setFilters((prev) => ({ ...prev, page: 1, page_size: nextSize }))}
            pageCount={pageCount}
            pageIndex={page - 1}
            pageSize={pageSize}
            totalItems={total}
          />
        )}
      </Panel>

      <InlineBanner tone="neutral">
        轻量文章台账支持外部成稿免前置审批直录与一稿多平台 URL 登记；系统绝不为外部粘贴稿件伪造 AI 生成作业，也绝不把“已登记 URL”等同于“已核验通过”。
      </InlineBanner>

      <Dialog
        open={pasteOpen}
        onOpenChange={(nextOpen) => {
          if (!nextOpen && createMutation.isPending) return;
          if (!nextOpen) {
            setProductId('');
            setFormError(null);
          }
          setPasteOpen(nextOpen);
        }}
      >
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>粘贴 / 录入文章</DialogTitle>
            <DialogDescription>
              无需前置事实审批或 Brief，直接录入外部 AI 或人工稿件；系统绝不伪造生成作业。
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3.5">
            {formError && <InlineBanner role="alert" tone="danger">{formError}</InlineBanner>}
            <div className="space-y-1.5 text-[13px]">
              <span className="block font-medium text-text-primary">关联产品 *</span>
              <ArticleProductSelect
                ariaLabel="关联产品"
                emptyOptionLabel="请选择产品"
                enabled={pasteOpen}
                searchAriaLabel="搜索关联产品"
                value={productId}
                onChange={setProductId}
              />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block space-y-1.5 text-[13px]">
                <span className="font-medium text-text-primary">文章来源</span>
                <select
                  aria-label="文章来源"
                  className="h-9 w-full rounded-[var(--radius-control)] border border-border-default bg-surface-panel px-3 text-[13px] text-text-primary shadow-[var(--shadow-control)] outline-none transition-[color,border-color,box-shadow] duration-150 hover:border-border-strong focus-visible:border-ring focus-visible:ring-[length:var(--focus-ring-width)] focus-visible:ring-ring/50"
                  value={originType}
                  onChange={(e) => setOriginType(e.target.value as ArticleOriginType)}
                >
                  <option value="EXTERNAL_AI">外部 AI 生成</option>
                  <option value="HUMAN">人工编写</option>
                  <option value="OTHER">其他来源</option>
                </select>
              </label>
              {originType === 'EXTERNAL_AI' && (
                <label className="block space-y-1.5 text-[13px]">
                  <span className="font-medium text-text-primary">外部模型名称（可选）</span>
                  <Input
                    placeholder="例如 DeepSeek / Kimi / Claude"
                    value={externalModelName}
                    onChange={(e) => setExternalModelName(e.target.value)}
                  />
                </label>
              )}
            </div>
            <label className="block space-y-1.5 text-[13px]">
              <span className="font-medium text-text-primary">文章标题 *</span>
              <Input
                placeholder="输入完整标题"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
            </label>
            <label className="block space-y-1.5 text-[13px]">
              <span className="font-medium text-text-primary">摘要（可选）</span>
              <Input
                placeholder="一句话概述核心观点"
                value={summary}
                onChange={(e) => setSummary(e.target.value)}
              />
            </label>
            <label className="block space-y-1.5 text-[13px]">
              <span className="font-medium text-text-primary">目标关键词（逗号分隔，可选）</span>
              <Input
                placeholder="例如 低功耗运放, 工业控制"
                value={keywordsText}
                onChange={(e) => setKeywordsText(e.target.value)}
              />
            </label>
            <label className="block space-y-1.5 text-[13px]">
              <span className="font-medium text-text-primary">正文（Markdown） *</span>
              <Textarea
                aria-label="正文（Markdown）"
                className="min-h-44 font-mono text-[13px]"
                placeholder="直接粘贴文章正文 Markdown…"
                value={bodyMarkdown}
                onChange={(e) => setBodyMarkdown(e.target.value)}
              />
            </label>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setPasteOpen(false)}>取消</Button>
            <Button disabled={createMutation.isPending} type="button" onClick={() => createMutation.mutate()}>
              {createMutation.isPending ? '保存中…' : '保存文章'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={copyOpen}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) {
            setCopyProductId('');
            setCopyError(null);
            setCopyStatus(null);
            setCopiedText(null);
          }
          setCopyOpen(nextOpen);
        }}
      >
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>一键复制提示词与产品资料</DialogTitle>
            <DialogDescription>
              仅组合已标为 PUBLIC 的产品资料并自动剥离内部溯源字段，可粘贴到您常用的外部 AI。
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3.5">
            {copyError && <InlineBanner role="alert" tone="danger">{copyError}</InlineBanner>}
            {copyStatus && <InlineBanner role="status" tone="info">{copyStatus}</InlineBanner>}
            <div className="space-y-1.5 text-[13px]">
              <span className="block font-medium text-text-primary">选择产品 *</span>
              <ArticleProductSelect
                ariaLabel="复制包产品"
                emptyOptionLabel="请选择产品"
                enabled={copyOpen}
                searchAriaLabel="搜索复制包产品"
                value={copyProductId}
                onChange={setCopyProductId}
              />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <Input
                placeholder="写作目的（可选，如：知乎选型对比）"
                value={copyGoal}
                onChange={(e) => setCopyGoal(e.target.value)}
              />
              <Input
                placeholder="目标读者（可选，如：工业硬件工程师）"
                value={copyAudience}
                onChange={(e) => setCopyAudience(e.target.value)}
              />
            </div>
            <Input
              placeholder="要回答的核心问题（可选）"
              value={copyQuestion}
              onChange={(e) => setCopyQuestion(e.target.value)}
            />
            {copiedText && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs text-text-muted">
                  <span>已脱敏 PUBLIC 组合提示词</span>
                  <Button
                    size="xs"
                    type="button"
                    variant="outline"
                    onClick={async () => {
                      try {
                        await navigator.clipboard.writeText(copiedText);
                        setCopyStatus('已重新复制到剪贴板');
                      } catch {
                        setCopyStatus('剪贴板写入受限，请全选下方文本手动复制');
                      }
                    }}
                  >
                    再次复制
                  </Button>
                </div>
                <Textarea
                  readOnly
                  className="min-h-48 font-mono text-xs"
                  value={copiedText}
                />
              </div>
            )}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setCopyOpen(false)}>关闭</Button>
            <Button disabled={bundleMutation.isPending} type="button" onClick={() => bundleMutation.mutate()}>
              {bundleMutation.isPending ? '生成中…' : '生成并复制'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ArticleGenerateDialog
        csrfToken={csrfToken}
        onCreated={(article) => {
          setCreatedBanner(article);
          onArticleCreated?.(article.id);
        }}
        onOpenChange={setGenerateOpen}
        open={generateOpen}
      />
    </div>
  );
}
