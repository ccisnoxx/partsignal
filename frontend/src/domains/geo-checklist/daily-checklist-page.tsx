import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ClockIcon, PlusIcon, SearchIcon } from 'lucide-react';
import { useState } from 'react';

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
import { DailyChecklistCapture } from './daily-checklist-capture';
import { DailyChecklistEvidenceSheet } from './daily-checklist-evidence-sheet';
import {
  createDirectObservationIdempotencyKey,
  promptCategoryLabels,
  runStatusLabels,
  todayLocalDate,
} from './daily-checklist.model';

type Props = {
  csrfToken: string | null;
};

const selectClass =
  'h-9 rounded-[var(--radius-control)] border border-border-default bg-surface-panel px-3 text-[13px] text-text-primary outline-none transition-[color,border-color,box-shadow] duration-150 hover:border-border-strong focus-visible:border-ring focus-visible:ring-[length:var(--focus-ring-width)] focus-visible:ring-ring/50';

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

export function DailyChecklistPage({ csrfToken }: Props) {
  const queryClient = useQueryClient();
  const [targetDate, setTargetDate] = useState(todayLocalDate);
  const [categoryFilter, setCategoryFilter] = useState<PromptCategory | ''>('');
  const [statusFilter, setStatusFilter] = useState<RunStatus | ''>('');
  const [searchText, setSearchText] = useState('');
  const [activeRunId, setActiveRunId] = useState<string | null>(null);
  const [directPendingItem, setDirectPendingItem] = useState<DailyChecklistItem | null>(null);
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
      const selectedPrompt = checklistQuery.data?.prompts.find((p) => p.id === directPromptId);
      const selectedProfile = checklistQuery.data?.profiles.find((p) => p.id === directProfileId);
      const [metaCategory, metaPriority] = (selectedPrompt?.meta ?? 'NATURAL_DEMAND:STANDARD').split(':');
      const [platformName = '人工平台', profileName = selectedProfile?.label ?? '人工配置'] = (
        selectedProfile?.label ?? ''
      ).split(' · ');

      const syntheticItem: DailyChecklistItem = {
        run_id: created.run_id,
        batch_id: created.batch_id,
        plan_id: null,
        plan_name: null,
        prompt_variant_id: directPromptId,
        prompt_text: selectedPrompt?.label ?? '单条人工直录问题',
        prompt_category:
          metaCategory === 'BRAND_MODEL' || metaCategory === 'ARTICLE_LOOKUP'
            ? metaCategory
            : 'NATURAL_DEMAND',
        prompt_priority: metaPriority || 'STANDARD',
        collection_profile_id: directProfileId,
        profile_name: profileName,
        platform_name: platformName,
        web_search_policy: selectedProfile?.meta ?? 'OPTIONAL',
        require_screenshot: selectedProfile?.require_screenshot ?? true,
        status: created.run_status,
        revision: 0,
        entry_kind: created.entry_kind,
        is_backfill: created.is_backfill,
        backfill_source: directKind === 'BACKFILL' ? directBackfillSource.trim() : null,
        assignee_id: null,
        assignee_name: null,
        target_article_publication_id:
          directKind === 'ARTICLE_LOOKUP' && directPubId ? directPubId : null,
        effective_at: new Date().toISOString(),
        collected_at: null,
        query_modified: false,
        error_code: null,
        error_summary: null,
        has_answer: false,
        has_brand_or_product_mention: null,
        linked_article_count: 0,
        pending_candidate_link_count: 0,
      };

      setDirectOpen(false);
      setDirectBackfillSource('');
      setDirectIdempotencyKey(createDirectObservationIdempotencyKey());
      setErrorMsg(null);
      setFeedback('已创建单条直录任务，请在下方完成截图上传、粘贴回答与人工确认。');
      setDirectPendingItem(syntheticItem);
      setActiveRunId(created.run_id);
      await queryClient.invalidateQueries({ queryKey: checklistKeys.all });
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
  const activeItem: DailyChecklistItem | undefined =
    allItems.find((i) => i.run_id === activeRunId)
    ?? (directPendingItem && directPendingItem.run_id === activeRunId ? directPendingItem : undefined);
  const selectedDirectProfile = data?.profiles.find((p) => p.id === directProfileId);

  const plannedTotal = data?.summary.planned_total ?? 0;
  const completedCount = data?.summary.completed_count ?? 0;
  const progressPct = plannedTotal > 0 ? Math.round((completedCount / plannedTotal) * 100) : 0;

  async function handleRunCompleted(finalStatus: RunStatus) {
    await queryClient.invalidateQueries({ queryKey: checklistKeys.all });
    const nextPending = allItems.find((i) => i.run_id !== activeRunId && i.status === 'PENDING');
    setDirectPendingItem(null);
    setActiveRunId(nextPending ? nextPending.run_id : null);
    if (finalStatus === 'COMPLETED') {
      setFeedback('已确认分析并保存当前观测记录，已计入效果看板。');
    } else if (finalStatus === 'FAILED') {
      setFeedback('已记录采集异常，该样本不会混入未命中分母。');
    } else {
      setFeedback('已保存当前观测记录（状态：待判断），待人工复核确认后才会进入领导看板。');
    }
  }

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
          className="flex flex-col gap-5 rounded-[var(--radius-panel)] border border-border-subtle bg-surface-panel p-5 shadow-[var(--shadow-panel)] lg:flex-row lg:items-center lg:justify-between lg:px-6"
        >
          <div className="space-y-1">
            <h2 className="type-section-title text-text-primary">
              {plannedTotal === 0
                ? '当日尚未生成监测任务'
                : completedCount >= plannedTotal
                  ? '今日核心监测已全部完成'
                  : '今天的监测正在推进'}
            </h2>
            <p className="text-xs tabular-nums text-text-muted">
              {data.target_date} · 计划总数 {plannedTotal} 条 · 时区 {data.timezone}
            </p>
          </div>

          <div className="min-w-0 flex-1 lg:max-w-sm">
            <div className="mb-2 flex items-center justify-between text-xs">
              <span className="tabular-nums text-text-muted">已完成 {completedCount} / {plannedTotal} 条</span>
              <strong className="font-semibold tabular-nums text-primary">{progressPct}%</strong>
            </div>
            <div
              aria-label="今日监测完成进度"
              aria-valuemax={100}
              aria-valuemin={0}
              aria-valuenow={progressPct}
              className="h-1.5 w-full overflow-hidden rounded-full bg-chart-track"
              role="progressbar"
            >
              <div
                className="h-full rounded-full bg-primary transition-[width] duration-200 ease-out"
                style={{ width: `${progressPct}%` }}
              />
            </div>
          </div>

          <dl className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs tabular-nums">
            <div className="flex items-baseline gap-1.5">
              <dt className="text-text-muted">待采集</dt>
              <dd className="font-semibold text-warning">{data.summary.pending_count}</dd>
            </div>
            <div className="flex items-baseline gap-1.5">
              <dt className="text-text-muted">待判断</dt>
              <dd className="font-semibold text-info">{data.summary.needs_review_count}</dd>
            </div>
            <div className="flex items-baseline gap-1.5">
              <dt className="text-text-muted">已完成</dt>
              <dd className="font-semibold text-success">{data.summary.completed_count}</dd>
            </div>
            <div className="flex items-baseline gap-1.5">
              <dt className="text-text-muted">异常</dt>
              <dd className="font-semibold text-danger">{data.summary.failed_count}</dd>
            </div>
          </dl>
        </section>
      )}

      {activeItem && activeItem.status === 'PENDING' && (
        <DailyChecklistCapture
          csrfToken={csrfToken}
          item={activeItem}
          key={activeItem.run_id}
          onClose={() => {
            setDirectPendingItem(null);
            setActiveRunId(null);
          }}
          onCompleted={handleRunCompleted}
        />
      )}

      <div className="space-y-4">
        <div
          aria-label="按监测状态筛选"
          className="flex items-center gap-6 overflow-x-auto border-b border-border-subtle"
          role="tablist"
        >
          {statusTabs.map((tab) => {
            const active = statusFilter === tab.value;
            return (
              <button
                aria-selected={active}
                className={cn(
                  'relative inline-flex shrink-0 items-center gap-1.5 border-b-2 pb-3 text-[13px] font-medium whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50',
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
                  <span className="text-xs tabular-nums opacity-80">{tab.count}</span>
                )}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <label className="relative block w-full max-w-sm min-w-0">
            <span className="sr-only">搜索监测问题或平台</span>
            <SearchIcon
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-text-tertiary"
            />
            <Input
              className="pl-9"
              onChange={(e) => setSearchText(e.target.value)}
              placeholder="搜索问题、平台或计划…"
              type="search"
              value={searchText}
            />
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
                  <tr className="hover:bg-surface-hover" key={row.run_id}>
                    <td className="max-w-md px-4 py-3.5">
                      <div className="font-medium leading-snug text-text-primary">{row.prompt_text}</div>
                      <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-text-muted">
                        {row.plan_name && <span>{row.plan_name}</span>}
                        {row.is_backfill && (
                          <Badge variant="info">补录：{row.backfill_source || '历史记录'}</Badge>
                        )}
                        {row.query_modified && <Badge variant="warning">实际已改问</Badge>}
                      </div>
                    </td>
                    <td className="px-3 py-3.5 whitespace-nowrap">
                      <Badge variant="secondary">{promptCategoryLabels[row.prompt_category]}</Badge>
                    </td>
                    <td className="px-3 py-3.5 whitespace-nowrap">
                      <div className="font-medium text-text-primary">{row.platform_name}</div>
                      <div className="text-[11px] text-text-muted">{row.profile_name}</div>
                    </td>
                    <td className="px-3 py-3.5 whitespace-nowrap text-text-secondary">
                      {row.assignee_name ?? '未分派'}
                    </td>
                    <td className="px-3 py-3.5 space-y-1 whitespace-nowrap">
                      <Badge variant={statusBadgeTone(row.status)}>{runStatusLabels[row.status]}</Badge>
                      {row.has_brand_or_product_mention !== null && (
                        <div className="text-[11px] text-text-muted">
                          {row.has_brand_or_product_mention ? '命中品牌/产品' : '未提及'}
                          {row.linked_article_count > 0 ? ` · 引用 ${row.linked_article_count} 篇` : ''}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3.5 text-right whitespace-nowrap">
                      {row.status === 'PENDING' ? (
                        <Button
                          onClick={() => setActiveRunId(row.run_id)}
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
          <div className="flex items-center justify-between border-t border-border-subtle px-4 py-3 text-[11px] text-text-muted">
            <span>显示 {items.length} / {allItems.length} 条 · 每条代表一次问题 × 平台回答级采样</span>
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
