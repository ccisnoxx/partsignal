import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ClockIcon, PlusIcon, RotateCcwIcon, SearchIcon, XIcon } from 'lucide-react';
import { useState } from 'react';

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
import { EmptyState, KeyValueList, Panel } from '@/design-system/workspace/panel';
import { cn } from '@/shared/lib/utils';
import {
  checklistKeys,
  createDirectObservation,
  dailyChecklistQueryOptions,
  ensureDailyChecklist,
  type DailyChecklistItem,
  type PromptCategory,
  type RunStatus,
} from './daily-checklist.api';
import { DailyChecklistEvidenceSheet } from './daily-checklist-evidence-sheet';
import {
  createDirectObservationIdempotencyKey,
  promptCategoryLabels,
  runStatusLabels,
  todayLocalDate,
} from './daily-checklist.model';

type Props = {
  csrfToken: string | null;
  onOpenRunEntry: (runId: string) => void;
};

const selectClass =
  'h-9 rounded-[var(--radius-control)] border border-border-default bg-surface-panel px-3 text-[13px] text-text-primary shadow-[var(--shadow-control)] outline-none transition-[color,border-color,box-shadow] duration-150 hover:border-border-strong focus-visible:border-ring focus-visible:ring-[length:var(--focus-ring-width)] focus-visible:ring-ring/50';

const categorySelectItems = [
  { value: 'ALL', label: '全部问题类型' },
  { value: 'NATURAL_DEMAND', label: '自然需求' },
  { value: 'BRAND_MODEL', label: '品牌/型号' },
  { value: 'ARTICLE_LOOKUP', label: '文章定位核查' },
] as const;

function statusBadgeTone(status: RunStatus): 'success' | 'warning' | 'info' | 'destructive' | 'secondary' {
  if (status === 'COMPLETED') return 'success';
  if (status === 'PENDING') return 'warning';
  if (status === 'NEEDS_REVIEW') return 'info';
  if (status === 'FAILED') return 'destructive';
  return 'secondary';
}

export function DailyChecklistPage({ csrfToken, onOpenRunEntry }: Props) {
  const queryClient = useQueryClient();
  const [targetDate, setTargetDate] = useState(todayLocalDate);
  const [categoryFilter, setCategoryFilter] = useState<PromptCategory | ''>('');
  const [statusFilter, setStatusFilter] = useState<RunStatus | ''>('');
  const [searchText, setSearchText] = useState('');
  const [evidenceItem, setEvidenceItem] = useState<DailyChecklistItem | null>(null);

  const [directOpen, setDirectOpen] = useState(false);
  const [directKind, setDirectKind] = useState<'BACKFILL' | 'EXPLORATORY' | 'ARTICLE_LOOKUP'>('BACKFILL');
  const [directPromptId, setDirectPromptId] = useState('');
  const [directProfileId, setDirectProfileId] = useState('');
  const [directBackfillSource, setDirectBackfillSource] = useState('');
  const [directPubId, setDirectPubId] = useState('');
  const [directIdempotencyKey, setDirectIdempotencyKey] = useState(() =>
    createDirectObservationIdempotencyKey(),
  );
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const queryParams = {
    target_date: targetDate,
    category: categoryFilter || undefined,
    status: statusFilter || undefined,
  };
  const checklistQuery = useQuery(dailyChecklistQueryOptions(queryParams));

  const ensureMutation = useMutation({
    mutationFn: async () => {
      if (!csrfToken) throw new Error('缺少 CSRF 令牌');
      return ensureDailyChecklist(targetDate, csrfToken);
    },
    onSuccess: async (data) => {
      setErrorMsg(null);
      setFeedback(
        data.created_run_count > 0
          ? `已生成 ${data.created_run_count} 条待监测样本`
          : '当日核心基线清单已存在，未重复生成',
      );
      await queryClient.invalidateQueries({ queryKey: checklistKeys.all });
    },
    onError: (err) => setErrorMsg(err instanceof Error ? err.message : '生成今日清单失败'),
  });

  const directMutation = useMutation({
    mutationFn: async () => {
      if (!csrfToken) throw new Error('缺少 CSRF 令牌');
      if (!directPromptId || !directProfileId) throw new Error('请选择问题和监测平台');
      if (directKind === 'BACKFILL' && !directBackfillSource.trim()) {
        throw new Error('历史补录必须填写来源说明');
      }
      // 两阶段直录：第一步仅幂等创建 PENDING 运行，随后复用标准录入页完成截图、北京时间、预判与显式确认。
      return createDirectObservation(
        {
          entry_kind: directKind,
          prompt_variant_id: directPromptId,
          collection_profile_id: directProfileId,
          backfill_source: directKind === 'BACKFILL' ? directBackfillSource.trim() : null,
          target_article_publication_id:
            directKind === 'ARTICLE_LOOKUP' && directPubId ? directPubId : null,
        },
        csrfToken,
        directIdempotencyKey,
      );
    },
    onSuccess: async (created) => {
      setDirectOpen(false);
      setDirectBackfillSource('');
      setDirectIdempotencyKey(createDirectObservationIdempotencyKey());
      setErrorMsg(null);
      await queryClient.invalidateQueries({ queryKey: checklistKeys.all });
      onOpenRunEntry(created.run_id);
    },
    onError: (err) => setErrorMsg(err instanceof Error ? err.message : '单条直录失败'),
  });

  const data = checklistQuery.data;
  const allItems = data?.items ?? [];
  const normalizedSearch = searchText.trim().toLowerCase();
  const items = normalizedSearch
    ? allItems.filter((row) =>
        `${row.prompt_text} ${row.platform_name} ${row.profile_name} ${row.plan_name ?? ''}`
          .toLowerCase()
          .includes(normalizedSearch),
      )
    : allItems;
  const selectedDirectProfile = data?.profiles.find((p) => p.id === directProfileId);

  const plannedTotal = data?.summary.planned_total ?? 0;
  const completedCount = data?.summary.completed_count ?? 0;
  const needsReviewCount = data?.summary.needs_review_count ?? 0;
  const failedCount = data?.summary.failed_count ?? 0;
  const progressPct = plannedTotal > 0 ? Math.round((completedCount / plannedTotal) * 100) : 0;
  const reviewPct = plannedTotal > 0 ? Math.round((needsReviewCount / plannedTotal) * 100) : 0;
  const failedPct = plannedTotal > 0 ? Math.round((failedCount / plannedTotal) * 100) : 0;
  const hasActiveFilters = Boolean(statusFilter || categoryFilter || normalizedSearch);

  const summaryQuickFilters: Array<{
    key: RunStatus;
    label: string;
    count: number;
    dotClass: string;
    valueClass: string;
  }> = [
    {
      key: 'PENDING',
      label: '待采集',
      count: data?.summary.pending_count ?? 0,
      dotClass: 'bg-warning',
      valueClass: 'text-warning',
    },
    {
      key: 'NEEDS_REVIEW',
      label: '待判断',
      count: needsReviewCount,
      dotClass: 'bg-info',
      valueClass: 'text-info',
    },
    {
      key: 'COMPLETED',
      label: '已完成',
      count: completedCount,
      dotClass: 'bg-success',
      valueClass: 'text-success',
    },
    {
      key: 'FAILED',
      label: '异常',
      count: failedCount,
      dotClass: 'bg-danger',
      valueClass: 'text-danger',
    },
  ];

  const statusTabs: Array<{ value: RunStatus | ''; label: string; count?: number }> = [
    { value: '', label: '全部任务', count: data?.summary.planned_total },
    { value: 'PENDING', label: '待采集', count: data?.summary.pending_count },
    { value: 'NEEDS_REVIEW', label: '待判断', count: data?.summary.needs_review_count },
    { value: 'COMPLETED', label: '已完成', count: data?.summary.completed_count },
    { value: 'FAILED', label: '采集异常', count: data?.summary.failed_count },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Input
              aria-label="监测日期"
              className="w-40"
              onChange={(e) => setTargetDate(e.target.value)}
              type="date"
              value={targetDate}
            />
            <Button
              onClick={() => {
                setErrorMsg(null);
                setDirectOpen(true);
              }}
              type="button"
              variant="outline"
            >
              <ClockIcon aria-hidden="true" className="size-4" />
              历史补录 / 单条直录
            </Button>
            <Button
              disabled={ensureMutation.isPending}
              onClick={() => ensureMutation.mutate()}
              type="button"
            >
              <PlusIcon aria-hidden="true" className="size-4" />
              {ensureMutation.isPending ? '生成中…' : '生成今日清单'}
            </Button>
          </div>
        }
        description="按固定问题完成人工查询，记录真实回答与引用，积累可比较的回答级观察样本。"
        title="今日监测"
      />

      {feedback && <InlineBanner tone="success">{feedback}</InlineBanner>}
      {errorMsg && !directOpen && <InlineBanner role="alert" tone="danger">{errorMsg}</InlineBanner>}

      {data && (
        <section
          aria-label="当日监测进度"
          className="flex flex-col gap-5 rounded-[var(--radius-panel)] border border-border-subtle/95 bg-surface-panel p-5 shadow-[var(--shadow-panel)] lg:flex-row lg:items-center lg:justify-between lg:px-6"
        >
          <div className="flex items-center gap-4">
            <RingProgress
              centerLabel={
                <span className="font-mono text-[11px] font-semibold tabular-nums text-text-primary">
                  {progressPct}%
                </span>
              }
              size={54}
              strokeWidth={5}
              tone={completedCount >= plannedTotal && plannedTotal > 0 ? 'success' : 'primary'}
              value={plannedTotal > 0 ? completedCount / plannedTotal : null}
            />
            <div className="min-w-0 space-y-1">
              <h2 className="type-section-title text-text-primary">
                {plannedTotal === 0
                  ? '当日尚未生成监测任务'
                  : completedCount >= plannedTotal
                    ? '今日核心监测已全部完成'
                    : '今天的监测正在推进'}
              </h2>
              <p className="font-mono text-[11.5px] tabular-nums text-text-muted">
                {data.target_date} · 计划总数 {plannedTotal} 条 · {data.timezone}
              </p>
            </div>
          </div>

          <div className="min-w-0 flex-1 lg:max-w-sm">
            <div className="mb-2 flex items-center justify-between text-xs">
              <span className="tabular-nums text-text-muted">
                已完成 <strong className="font-mono font-semibold text-text-primary">{completedCount}</strong> /{' '}
                <span className="font-mono">{plannedTotal}</span> 条
              </span>
              <strong className="font-mono font-semibold tabular-nums text-primary">{progressPct}%</strong>
            </div>
            <div
              aria-label="今日监测完成进度"
              aria-valuemax={100}
              aria-valuemin={0}
              aria-valuenow={progressPct}
              className="flex h-2 w-full overflow-hidden rounded-full bg-chart-track"
              role="progressbar"
            >
              <div
                className="h-full bg-chart-2 transition-[width] duration-200 ease-out"
                style={{ width: `${Math.min(100, progressPct)}%` }}
              />
              {reviewPct > 0 && (
                <div
                  className="h-full bg-info/80 transition-[width] duration-200 ease-out"
                  style={{ width: `${Math.min(100 - progressPct, reviewPct)}%` }}
                />
              )}
              {failedPct > 0 && (
                <div
                  className="h-full bg-danger/80 transition-[width] duration-200 ease-out"
                  style={{ width: `${Math.min(Math.max(0, 100 - progressPct - reviewPct), failedPct)}%` }}
                />
              )}
            </div>
          </div>

          <div
            aria-label="状态快捷统计筛选"
            className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:shrink-0"
            role="group"
          >
            {summaryQuickFilters.map((stat) => {
              const active = statusFilter === stat.key;
              return (
                <button
                  aria-pressed={active}
                  className={cn(
                    'flex items-center justify-between gap-2.5 rounded-[var(--radius-control)] border px-3 py-2 text-left text-xs tabular-nums transition-colors focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50',
                    active
                      ? 'border-info-border bg-surface-selected shadow-[inset_0_1px_0_rgba(255,255,255,0.4)]'
                      : 'border-border-subtle/85 bg-surface-raised/55 hover:border-border-strong hover:bg-surface-panel',
                  )}
                  key={stat.key}
                  onClick={() => setStatusFilter((curr) => (curr === stat.key ? '' : stat.key))}
                  type="button"
                >
                  <span className="inline-flex items-center gap-1.5 text-text-muted">
                    <span aria-hidden="true" className={cn('size-1.5 rounded-full', stat.dotClass)} />
                    <span>{stat.label}</span>
                  </span>
                  <span className={cn('font-mono text-[13px] font-semibold', stat.valueClass)}>
                    {stat.count}
                  </span>
                </button>
              );
            })}
          </div>
        </section>
      )}

      <div className="overflow-hidden rounded-[var(--radius-panel)] border border-border-subtle/95 bg-surface-panel shadow-[var(--shadow-panel)]">
        <div
          aria-label="按监测状态筛选"
          className="flex items-center gap-6 overflow-x-auto border-b border-border-subtle bg-surface-raised/45 px-4 pt-1"
          role="tablist"
        >
          {statusTabs.map((tab) => {
            const active = statusFilter === tab.value;
            return (
              <button
                aria-selected={active}
                className={cn(
                  'relative inline-flex shrink-0 items-center gap-1.5 border-b-2 py-2.5 text-[13px] font-medium whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50',
                  active
                    ? 'border-primary font-semibold text-primary'
                    : 'border-transparent text-text-muted hover:text-text-primary',
                )}
                key={tab.value || 'ALL'}
                onClick={() => setStatusFilter(tab.value)}
                role="tab"
                type="button"
              >
                <span>{tab.label}</span>
                {tab.count !== undefined && (
                  <span
                    className={cn(
                      'rounded-full px-1.5 py-0.5 font-mono text-[11px] leading-none tabular-nums',
                      active
                        ? 'bg-surface-selected text-info'
                        : 'bg-surface-raised text-text-muted',
                    )}
                  >
                    {tab.count}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
          <label className="relative block w-full max-w-sm min-w-0">
            <span className="sr-only">搜索监测问题或平台</span>
            <SearchIcon
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-text-tertiary"
            />
            <Input
              className="pr-8 pl-9"
              onChange={(e) => setSearchText(e.target.value)}
              placeholder="搜索问题、平台或计划…"
              type="search"
              value={searchText}
            />
            {searchText && (
              <button
                aria-label="清空搜索词"
                className="absolute top-1/2 right-2.5 -translate-y-1/2 rounded p-0.5 text-text-tertiary hover:bg-surface-raised hover:text-text-primary"
                onClick={() => setSearchText('')}
                type="button"
              >
                <XIcon aria-hidden="true" className="size-3.5" />
              </button>
            )}
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <Select
              items={[...categorySelectItems]}
              onValueChange={(next) =>
                setCategoryFilter(!next || next === 'ALL' ? '' : (next as PromptCategory))
              }
              value={categoryFilter || 'ALL'}
            >
              <SelectTrigger aria-label="按问题类型筛选" className="min-w-[9.5rem]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {categorySelectItems.map((item) => (
                  <SelectItem key={item.value} value={item.value}>
                    {item.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {hasActiveFilters && (
              <Button
                onClick={() => {
                  setStatusFilter('');
                  setCategoryFilter('');
                  setSearchText('');
                }}
                size="sm"
                type="button"
                variant="ghost"
              >
                <RotateCcwIcon aria-hidden="true" className="size-3.5" />
                重置筛选
              </Button>
            )}
          </div>
        </div>
      </div>

      {checklistQuery.isLoading ? (
        <Panel>
          <div className="space-y-3" aria-busy="true">
            <Skeleton className="h-10" />
            <Skeleton className="h-12" />
            <Skeleton className="h-12" />
          </div>
        </Panel>
      ) : checklistQuery.isError ? (
        <InlineBanner
          actions={
            <Button onClick={() => void checklistQuery.refetch()} size="sm" type="button" variant="outline">
              重试
            </Button>
          }
          role="alert"
          tone="danger"
        >
          {checklistQuery.error instanceof Error ? checklistQuery.error.message : '加载失败'}
        </InlineBanner>
      ) : items.length === 0 ? (
        <Panel>
          <EmptyState
            action={
              <>
                <Button onClick={() => ensureMutation.mutate()} type="button">
                  生成今日清单
                </Button>
                <Button onClick={() => setDirectOpen(true)} type="button" variant="outline">
                  历史补录 / 单条直录
                </Button>
              </>
            }
            description="当前筛选条件下暂无待监测记录。可生成当日核心基线清单，或使用历史补录与探索性直录。"
            title="暂无监测任务"
          />
        </Panel>
      ) : (
        <Panel flush>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-[13px]">
              <thead>
                <tr className="border-b border-border-subtle bg-surface-raised text-[11px] text-text-tertiary">
                  <th className="px-4 py-3 font-medium">监测问题</th>
                  <th className="px-3 py-3 font-medium">类型</th>
                  <th className="px-3 py-3 font-medium">平台</th>
                  <th className="px-3 py-3 font-medium">负责人</th>
                  <th className="px-3 py-3 font-medium">状态 / 结果</th>
                  <th className="px-4 py-3 text-right font-medium">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border-subtle">
                {items.map((row) => (
                  <tr className="transition-colors hover:bg-surface-hover" key={row.run_id}>
                    <td className="max-w-md px-4 py-3.5">
                      <div className="font-medium leading-snug text-text-primary">{row.prompt_text}</div>
                      <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-text-muted">
                        {row.plan_name && <span>{row.plan_name}</span>}
                        {row.is_backfill && (
                          <Badge dot variant="info">
                            补录：{row.backfill_source || '历史记录'}
                          </Badge>
                        )}
                        {row.query_modified && (
                          <Badge dot variant="warning">
                            实际已改问
                          </Badge>
                        )}
                      </div>
                    </td>
                    <td className="px-3 py-3.5 whitespace-nowrap">
                      <Badge variant="outline">{promptCategoryLabels[row.prompt_category]}</Badge>
                    </td>
                    <td className="px-3 py-3.5 whitespace-nowrap">
                      <div className="font-medium text-text-primary">{row.platform_name}</div>
                      <div className="text-[11px] text-text-muted">{row.profile_name}</div>
                    </td>
                    <td className="px-3 py-3.5 whitespace-nowrap text-text-secondary">
                      {row.assignee_name ?? '未分派'}
                    </td>
                    <td className="space-y-1 px-3 py-3.5 whitespace-nowrap">
                      <Badge dot variant={statusBadgeTone(row.status)}>
                        {runStatusLabels[row.status]}
                      </Badge>
                      {row.has_brand_or_product_mention !== null && (
                        <div
                          className={cn(
                            'text-[11px] tabular-nums',
                            row.has_brand_or_product_mention ? 'font-medium text-success' : 'text-text-muted',
                          )}
                        >
                          {row.has_brand_or_product_mention ? '命中品牌/产品' : '未提及'}
                          {row.linked_article_count > 0 ? ` · 引用 ${row.linked_article_count} 篇` : ''}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3.5 text-right whitespace-nowrap">
                      {row.status === 'PENDING' ? (
                        <Button
                          onClick={() => onOpenRunEntry(row.run_id)}
                          size="sm"
                          type="button"
                        >
                          开始录入
                        </Button>
                      ) : (
                        <Button
                          onClick={() => setEvidenceItem(row)}
                          size="sm"
                          type="button"
                          variant="outline"
                        >
                          {row.status === 'FAILED'
                            ? '查看异常'
                            : row.status === 'NEEDS_REVIEW'
                              ? '去判断 / 复核'
                              : '查看记录'}
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border-subtle bg-surface-raised/40 px-4 py-2.5 text-[11px] text-text-muted">
            <span className="tabular-nums">
              显示 <strong className="font-mono font-medium text-text-secondary">{items.length}</strong> /{' '}
              <span className="font-mono">{allItems.length}</span> 条 · 每条代表一次问题 × 平台回答级采样
            </span>
          </div>
        </Panel>
      )}

      <InlineBanner tone="neutral">
        未完成、采集失败与已查询未命中分别保留。探索性查询和文章定位核查不会混入自然提及率基线。
      </InlineBanner>

      <Dialog onOpenChange={setDirectOpen} open={directOpen}>
        <DialogContent className="sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>历史补录与探索性记录</DialogTitle>
            <DialogDescription>
              保留真实查询时间与来源，明确区分历史补录、探索性查询和文章定位核查，无需理解底层 Plan/Batch。
            </DialogDescription>
          </DialogHeader>
          {errorMsg && <InlineBanner role="alert" tone="danger">{errorMsg}</InlineBanner>}
          {data && (
            <div className="grid gap-5 md:grid-cols-[minmax(0,1.5fr)_minmax(14rem,1fr)]">
              <div className="space-y-4">
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="space-y-1.5 text-xs sm:col-span-2">
                    <span className="font-medium text-text-secondary">记录类型</span>
                    <select
                      aria-label="记录类型"
                      className={cn(selectClass, 'w-full')}
                      onChange={(e) => {
                        setDirectKind(e.target.value as typeof directKind);
                        setDirectIdempotencyKey(createDirectObservationIdempotencyKey());
                      }}
                      value={directKind}
                    >
                      <option value="BACKFILL">历史补录（保留原采集时间）</option>
                      <option value="EXPLORATORY">探索性新问题（不混入固定基线）</option>
                      <option value="ARTICLE_LOOKUP">文章定位核查（单独统计）</option>
                    </select>
                  </label>
                  <label className="space-y-1.5 text-xs">
                    <span className="font-medium text-text-secondary">
                      选择问题 <span className="text-danger">*</span>
                    </span>
                    <select
                      aria-label="选择问题"
                      className={cn(selectClass, 'w-full')}
                      onChange={(e) => {
                        setDirectPromptId(e.target.value);
                        setDirectIdempotencyKey(createDirectObservationIdempotencyKey());
                      }}
                      value={directPromptId}
                    >
                      <option value="">请选择问题…</option>
                      {data.prompts.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="space-y-1.5 text-xs">
                    <span className="font-medium text-text-secondary">
                      选择平台入口 <span className="text-danger">*</span>
                    </span>
                    <select
                      aria-label="选择平台入口"
                      className={cn(selectClass, 'w-full')}
                      onChange={(e) => {
                        setDirectProfileId(e.target.value);
                        setDirectIdempotencyKey(createDirectObservationIdempotencyKey());
                      }}
                      value={directProfileId}
                    >
                      <option value="">请选择平台…</option>
                      {data.profiles.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.label}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>

                {selectedDirectProfile && (
                  <InlineBanner tone={selectedDirectProfile.require_screenshot ? 'warning' : 'neutral'}>
                    {selectedDirectProfile.require_screenshot
                      ? '该平台入口要求上传现场截图；创建后将在标准录入面板中上传截图并完成预判确认。'
                      : '创建后将直接进入标准录入面板填写北京时间、粘贴回答并由人工核对确认。'}
                  </InlineBanner>
                )}

                {directKind === 'BACKFILL' && (
                  <label className="block space-y-1.5 text-xs">
                    <span className="font-medium text-text-secondary">
                      补录来源说明 <span className="text-danger">*</span>
                    </span>
                    <Input
                      onChange={(e) => {
                        setDirectBackfillSource(e.target.value);
                        setDirectIdempotencyKey(createDirectObservationIdempotencyKey());
                      }}
                      placeholder="如：上周豆包聊天记录截图"
                      value={directBackfillSource}
                    />
                  </label>
                )}

                {directKind === 'ARTICLE_LOOKUP' && (
                  <label className="block space-y-1.5 text-xs">
                    <span className="font-medium text-text-secondary">目标发布文章（可选）</span>
                    <select
                      aria-label="目标发布文章"
                      className={cn(selectClass, 'w-full')}
                      onChange={(e) => {
                        setDirectPubId(e.target.value);
                        setDirectIdempotencyKey(createDirectObservationIdempotencyKey());
                      }}
                      value={directPubId}
                    >
                      <option value="">不限定</option>
                      {data.publications.map((pub) => (
                        <option key={pub.id} value={pub.id}>
                          {pub.label}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
              </div>

              <Panel className="bg-surface-raised/50 shadow-none" title="两阶段直录说明">
                <InlineBanner className="mb-4" tone="info">
                  第一步仅幂等创建待录入任务（网络超时重试不产生重复记录）；第二步在录入面板补齐北京时间、截图、原文与人工确认。
                </InlineBanner>
                <KeyValueList
                  items={[
                    { label: '数据来源', value: '人工直录 / 历史证据' },
                    { label: '固定基线', value: '仅核心问题且未改问计入自然基线' },
                    { label: '文章定位', value: '单独展示，不计自然提及率' },
                  ]}
                />
              </Panel>
            </div>
          )}
          <DialogFooter>
            <Button onClick={() => setDirectOpen(false)} type="button" variant="outline">
              取消
            </Button>
            <Button
              disabled={directMutation.isPending}
              onClick={() => directMutation.mutate()}
              type="button"
            >
              {directMutation.isPending ? '创建中…' : '创建并进入录入'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <DailyChecklistEvidenceSheet
        csrfToken={csrfToken}
        item={evidenceItem}
        onClose={() => setEvidenceItem(null)}
      />
    </div>
  );
}
