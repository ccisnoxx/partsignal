import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { ClockIcon, HistoryIcon, MoreHorizontalIcon, PlusIcon, PrinterIcon } from 'lucide-react';
import { useState } from 'react';

import { InlineBanner } from '@/design-system/feedback/inline-banner';
import { PageHeader } from '@/design-system/layout/page-header';
import { Button, buttonVariants } from '@/design-system/primitives/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/design-system/primitives/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/design-system/primitives/dropdown-menu';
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
import { KeyValueList, MetricGrid, Panel } from '@/design-system/workspace/panel';
import { BUSINESS_TIMEZONE, BUSINESS_TIMEZONE_LABEL } from '@/shared/lib/business-time';
import { cn } from '@/shared/lib/utils';
import {
  createReportSnapshot,
  dashboardKeys,
  leadershipDashboardQueryOptions,
  leadershipFilterOptionsQueryOptions,
  type LeadershipDashboardQueryParams,
  type ReportSnapshotKind,
} from './leadership-dashboard.api';
import {
  buildDashboardDateRangeQuery,
  buildPresetDateInputs,
  cleanDashboardSearch,
  collectionModeLabels,
  detectActivePreset,
  resolveDashboardDateRange,
  type DashboardSearch,
} from './leadership-dashboard.model';
import { LeadershipDashboardView } from './leadership-dashboard-sections';
import { LeadershipEvidenceDrawer, type EvidenceSelection } from './leadership-evidence-drawer';

type Props = {
  canOperate: boolean;
  csrfToken: string | null;
  search?: DashboardSearch;
  onSearchChange?: (next: DashboardSearch) => void;
};

const selectClass =
  'h-9 rounded-[var(--radius-control)] border border-border-default bg-surface-panel px-3 text-[13px] text-text-primary outline-none transition-[color,border-color,box-shadow] duration-150 hover:border-border-strong focus-visible:border-ring focus-visible:ring-[length:var(--focus-ring-width)] focus-visible:ring-ring/50';

export function LeadershipDashboardPage({
  canOperate,
  csrfToken,
  search,
  onSearchChange,
}: Props) {
  const queryClient = useQueryClient();
  const [defaultRange] = useState(() => buildPresetDateInputs(7));
  const [localSearch, setLocalSearch] = useState<DashboardSearch>(() =>
    cleanDashboardSearch(search ?? {}),
  );
  const activeSearch = onSearchChange ? cleanDashboardSearch(search ?? {}) : localSearch;

  const { fromDate, toDate } = resolveDashboardDateRange(activeSearch, defaultRange);
  const granularity = activeSearch.bucket_granularity ?? 'DAY';
  const productId = activeSearch.product_id ?? '';
  const surfaceId = activeSearch.surface_id ?? '';
  const collectionMode = activeSearch.collection_mode ?? '';
  const activePreset = detectActivePreset(fromDate, toDate);
  const [evidenceSelection, setEvidenceSelection] = useState<EvidenceSelection | null>(null);

  function updateSearch(patch: Partial<DashboardSearch>) {
    const merged = cleanDashboardSearch({
      ...activeSearch,
      ...patch,
    });
    if (onSearchChange) {
      onSearchChange(merged);
    } else {
      setLocalSearch(merged);
    }
  }

  const [freezeOpen, setFreezeOpen] = useState(false);
  const [snapshotTitle, setSnapshotTitle] = useState('');
  const [snapshotKind, setSnapshotKind] = useState<ReportSnapshotKind>('WEEKLY');
  const [summaryNotes, setSummaryNotes] = useState('');
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const queryParams: LeadershipDashboardQueryParams = {
    ...buildDashboardDateRangeQuery(fromDate, toDate, BUSINESS_TIMEZONE),
    bucket_granularity: granularity,
    product_id: productId || undefined,
    surface_id: surfaceId || undefined,
    collection_mode: collectionMode || undefined,
  };

  const optionsQuery = useQuery(leadershipFilterOptionsQueryOptions());
  const dashboardQuery = useQuery(leadershipDashboardQueryOptions(queryParams));

  const freezeMutation = useMutation({
    mutationFn: async () => {
      if (!csrfToken) throw new Error('缺少 CSRF 令牌');
      const title = snapshotTitle.trim() || `GEO 效果快照（${fromDate} 至 ${toDate}）`;
      return createReportSnapshot(
        {
          report_kind: snapshotKind,
          title,
          ...buildDashboardDateRangeQuery(fromDate, toDate, BUSINESS_TIMEZONE),
          bucket_granularity: granularity,
          product_id: productId || null,
          surface_id: surfaceId || null,
          collection_mode: collectionMode || null,
          summary_notes: summaryNotes.trim(),
        },
        csrfToken,
      );
    },
    onSuccess: async (created) => {
      setFreezeOpen(false);
      setSnapshotTitle('');
      setSummaryNotes('');
      setErrorMsg(null);
      setFeedback(`已冻结快照「${created.title}」（v${created.revision_no}），后续历史补录不会篡改该版本。`);
      await queryClient.invalidateQueries({ queryKey: dashboardKeys.snapshots });
    },
    onError: (err) => setErrorMsg(err instanceof Error ? err.message : '冻结快照失败'),
  });

  function applyPreset(days: 7 | 30) {
    const next = buildPresetDateInputs(days);
    updateSearch({
      period_from_date: next.fromDate,
      period_to_date: next.toDate,
      bucket_granularity: days > 14 ? 'WEEK' : 'DAY',
    });
  }

  const selectedProductLabel = !productId
    ? '公司总览'
    : optionsQuery.data?.products.find((p) => p.id === productId)?.label
      ?? (optionsQuery.isLoading ? '加载中…' : `已选产品（${productId.slice(0, 8)}…）`);
  const selectedPlatformLabel = !surfaceId
    ? '全部平台'
    : optionsQuery.data?.platforms.find((s) => s.id === surfaceId)?.label
      ?? (optionsQuery.isLoading ? '加载中…' : `已选平台（${surfaceId.slice(0, 8)}…）`);

  const productSelectItems = [
    { value: 'ALL', label: '全部产品（公司总览）' },
    ...(optionsQuery.data?.products.map((p) => ({ value: p.id, label: p.label })) ?? []),
  ];
  const platformSelectItems = [
    { value: 'ALL', label: '全部平台' },
    ...(optionsQuery.data?.platforms.map((s) => ({ value: s.id, label: s.label })) ?? []),
  ];
  const modeSelectItems = [
    { value: 'ALL', label: '全部方式（分表展示）' },
    { value: 'MANUAL', label: '人工录入' },
    { value: 'API', label: 'API 采集' },
    { value: 'BROWSER', label: '浏览器采集' },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Link
              className={buttonVariants({ variant: 'outline' })}
              search={{
                period_from_date: fromDate,
                period_to_date: toDate,
                timezone: BUSINESS_TIMEZONE,
                bucket_granularity: granularity,
                product_id: productId || undefined,
                surface_id: surfaceId || undefined,
                collection_mode: collectionMode || undefined,
              }}
              to="/geo/dashboard/print"
            >
              <PrinterIcon aria-hidden="true" className="size-4" />
              打印视图
            </Link>
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button aria-label="更多总览视图" size="icon" type="button" variant="outline" />
                }
              >
                <MoreHorizontalIcon aria-hidden="true" className="size-4" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-48">
                <DropdownMenuGroup>
                  <DropdownMenuItem render={<Link to="/geo/dashboard/snapshots" />}>
                    <ClockIcon aria-hidden="true" />
                    冻结快照记录
                  </DropdownMenuItem>
                  <DropdownMenuItem render={<Link to="/geo/observations" />}>
                    <HistoryIcon aria-hidden="true" />
                    历史观测（只读）
                  </DropdownMenuItem>
                </DropdownMenuGroup>
              </DropdownMenuContent>
            </DropdownMenu>
            {canOperate && (
              <Button
                onClick={() => {
                  setErrorMsg(null);
                  setSnapshotTitle(`GEO 周报快照（${fromDate} 至 ${toDate}）`);
                  setFreezeOpen(true);
                }}
                type="button"
              >
                <PlusIcon aria-hidden="true" className="size-4" />
                冻结周报快照
              </Button>
            )}
          </div>
        }
        description="聚焦自然提及与文章引用，按实际采集时间聚合核心问题覆盖与首次被引文章，支持点击下钻原始证据与周报冻结。"
        title="GEO 效果总览"
      />

      {feedback && <InlineBanner tone="success">{feedback}</InlineBanner>}
      {errorMsg && !freezeOpen && <InlineBanner tone="danger">{errorMsg}</InlineBanner>}

      <section
        aria-label="看板筛选"
        className="flex flex-wrap items-end gap-x-3.5 gap-y-3 border-y border-border-subtle py-3.5"
      >
        <div className="grid w-full grid-cols-2 gap-2.5 sm:flex sm:w-auto sm:flex-wrap sm:items-end">
          <div className="space-y-1">
            <span className="block text-[11px] font-medium text-text-tertiary">产品视角</span>
            <Select
              items={productSelectItems}
              onValueChange={(next) =>
                updateSearch({ product_id: !next || next === 'ALL' ? undefined : next })
              }
              value={productId || 'ALL'}
            >
              <SelectTrigger aria-label="产品视角" className="w-full sm:w-auto sm:min-w-[11rem]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {productSelectItems.map((item) => (
                  <SelectItem key={item.value} value={item.value}>
                    {item.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1">
            <span className="block text-[11px] font-medium text-text-tertiary">搜索平台</span>
            <Select
              items={platformSelectItems}
              onValueChange={(next) =>
                updateSearch({ surface_id: !next || next === 'ALL' ? undefined : next })
              }
              value={surfaceId || 'ALL'}
            >
              <SelectTrigger aria-label="搜索平台" className="w-full sm:w-auto sm:min-w-[8rem]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {platformSelectItems.map((item) => (
                  <SelectItem key={item.value} value={item.value}>
                    {item.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1">
            <span className="block text-[11px] font-medium text-text-tertiary">采集方式</span>
            <Select
              items={modeSelectItems}
              onValueChange={(next) =>
                updateSearch({
                  collection_mode:
                    !next || next === 'ALL' ? undefined : (next as 'MANUAL' | 'API' | 'BROWSER'),
                })
              }
              value={collectionMode || 'ALL'}
            >
              <SelectTrigger aria-label="采集方式" className="w-full sm:w-auto sm:min-w-[10.5rem]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {modeSelectItems.map((item) => (
                  <SelectItem key={item.value} value={item.value}>
                    {item.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1">
            <span className="block text-[11px] font-medium text-text-tertiary">趋势粒度</span>
            <div className="inline-flex h-9 w-full items-center rounded-[var(--radius-control)] border border-border-subtle bg-surface-raised p-0.5 sm:w-auto">
              {(['DAY', 'WEEK'] as const).map((mode) => (
                <button
                  aria-pressed={granularity === mode}
                  className={cn(
                    'flex-1 rounded-[5px] px-2.5 py-1 text-xs font-medium transition-colors sm:flex-none',
                    granularity === mode
                      ? 'bg-surface-control-active text-text-primary shadow-[var(--shadow-panel)] ring-1 ring-border-subtle/80'
                      : 'text-text-muted hover:text-text-primary',
                  )}
                  key={mode}
                  onClick={() => updateSearch({ bucket_granularity: mode })}
                  type="button"
                >
                  {mode === 'DAY' ? '按日' : '按周'}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="flex w-full flex-col gap-2.5 sm:ml-auto sm:w-auto sm:flex-row sm:flex-wrap sm:items-end">
          <div className="space-y-1">
            <span className="block text-[11px] font-medium text-text-tertiary">快捷周期</span>
            <div className="inline-flex h-9 w-full items-center rounded-[var(--radius-control)] border border-border-subtle bg-surface-raised p-0.5 sm:w-auto">
              {([7, 30] as const).map((days) => (
                <button
                  aria-pressed={activePreset === days}
                  className={cn(
                    'flex-1 rounded-[5px] px-2.5 py-1 text-xs font-medium transition-colors sm:flex-none',
                    activePreset === days
                      ? 'bg-surface-control-active text-text-primary shadow-[var(--shadow-panel)] ring-1 ring-border-subtle/80'
                      : 'text-text-muted hover:text-text-primary',
                  )}
                  key={days}
                  onClick={() => applyPreset(days)}
                  type="button"
                >
                  近 {days} 天
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2 sm:flex sm:items-end">
            <label className="min-w-0 space-y-1 text-[11px]">
              <span className="block font-medium text-text-tertiary">开始日期</span>
              <Input
                className="h-9 w-full text-[13px] sm:w-36"
                onChange={(e) => {
                  const nextFrom = e.target.value;
                  if (!nextFrom) {
                    updateSearch({ period_from_date: undefined, period_to_date: undefined });
                    return;
                  }
                  updateSearch({
                    period_from_date: nextFrom,
                    period_to_date: nextFrom > toDate ? nextFrom : toDate,
                  });
                }}
                type="date"
                value={fromDate}
              />
            </label>

            <label className="min-w-0 space-y-1 text-[11px]">
              <span className="block font-medium text-text-tertiary">结束日期</span>
              <Input
                className="h-9 w-full text-[13px] sm:w-36"
                onChange={(e) => {
                  const nextTo = e.target.value;
                  if (!nextTo) {
                    updateSearch({ period_from_date: undefined, period_to_date: undefined });
                    return;
                  }
                  updateSearch({
                    period_from_date: nextTo < fromDate ? nextTo : fromDate,
                    period_to_date: nextTo,
                  });
                }}
                type="date"
                value={toDate}
              />
            </label>
          </div>
        </div>
      </section>

      {dashboardQuery.isLoading && (
        <div aria-busy="true" aria-label="正在汇总实时效果数据" className="space-y-5">
          <MetricGrid columns={4}>
            {[1, 2, 3, 4].map((idx) => (
              <Skeleton className="h-36 rounded-[var(--radius-panel)]" key={idx} />
            ))}
          </MetricGrid>
          <div className="grid gap-5 lg:grid-cols-[minmax(0,1.75fr)_minmax(18rem,1fr)]">
            <Skeleton className="h-72 rounded-[var(--radius-panel)]" />
            <Skeleton className="h-72 rounded-[var(--radius-panel)]" />
          </div>
        </div>
      )}

      {dashboardQuery.error && (
        <InlineBanner
          actions={
            <Button onClick={() => void dashboardQuery.refetch()} size="sm" type="button" variant="outline">
              重试
            </Button>
          }
          tone="danger"
        >
          {dashboardQuery.error instanceof Error
            ? dashboardQuery.error.message
            : '效果看板加载失败'}
        </InlineBanner>
      )}

      {dashboardQuery.data && (
        <LeadershipDashboardView
          data={dashboardQuery.data}
          onGranularityChange={(mode) => updateSearch({ bucket_granularity: mode })}
          onInspectEvidence={setEvidenceSelection}
        />
      )}

      {canOperate && (
        <Dialog onOpenChange={setFreezeOpen} open={freezeOpen}>
          <DialogContent className="sm:max-w-3xl">
            <DialogHeader>
              <DialogTitle>冻结本期报告</DialogTitle>
              <DialogDescription>
                保存当前统计范围、结论摘要和底层证据清单；冻结后该版本永久只读，后续补录不会改写历史定稿。
              </DialogDescription>
            </DialogHeader>
            {errorMsg && <InlineBanner tone="danger">{errorMsg}</InlineBanner>}
            <div className="grid gap-5 md:grid-cols-[minmax(0,1.5fr)_minmax(14rem,1fr)]">
              <div className="space-y-4">
                <div className="grid gap-4 sm:grid-cols-2">
                  <label className="space-y-1.5 text-xs">
                    <span className="font-medium text-text-secondary">
                      报告标题 <span className="text-danger">*</span>
                    </span>
                    <Input
                      onChange={(e) => setSnapshotTitle(e.target.value)}
                      placeholder="例如：2026年第48周 GEO 周报"
                      value={snapshotTitle}
                    />
                  </label>
                  <label className="space-y-1.5 text-xs">
                    <span className="font-medium text-text-secondary">周期类型</span>
                    <select
                      aria-label="报告周期类型"
                      className={cn(selectClass, 'w-full')}
                      onChange={(e) => setSnapshotKind(e.target.value as ReportSnapshotKind)}
                      value={snapshotKind}
                    >
                      <option value="WEEKLY">周报快照</option>
                      <option value="MONTHLY">月报快照</option>
                      <option value="CUSTOM">阶段快照</option>
                    </select>
                  </label>
                </div>
                <label className="block space-y-1.5 text-xs">
                  <span className="font-medium text-text-secondary">结论摘要（可选）</span>
                  <Textarea
                    className="min-h-28"
                    onChange={(e) => setSummaryNotes(e.target.value)}
                    placeholder="总结本期自然提及与文章引用观察及后续行动计划…"
                    value={summaryNotes}
                  />
                </label>
              </div>

              <Panel className="bg-surface-raised/50 shadow-none" title="冻结范围">
                <KeyValueList
                  items={[
                    { label: '统计周期', value: `${fromDate} 至 ${toDate}` },
                    { label: '统计时区', value: BUSINESS_TIMEZONE_LABEL },
                    { label: '趋势粒度', value: granularity === 'WEEK' ? '按周' : '按日' },
                    { label: '产品视角', value: selectedProductLabel },
                    { label: '平台范围', value: selectedPlatformLabel },
                    {
                      label: '采集方式',
                      value: collectionMode
                        ? (collectionModeLabels[collectionMode] ?? collectionMode)
                        : '全部方式',
                    },
                    {
                      label: '有效回答',
                      value: dashboardQuery.data
                        ? `${dashboardQuery.data.data_quality.completed_valid_count} 条`
                        : '—',
                    },
                  ]}
                />
                <InlineBanner className="mt-4" tone="info">
                  冻结后只读。需要更正时请创建新版本，并保留原版本。
                </InlineBanner>
              </Panel>
            </div>
            <DialogFooter>
              <Button onClick={() => setFreezeOpen(false)} type="button" variant="outline">
                取消
              </Button>
              <Button
                disabled={freezeMutation.isPending}
                onClick={() => freezeMutation.mutate()}
                type="button"
              >
                {freezeMutation.isPending ? '正在冻结…' : '确认冻结'}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}

      <LeadershipEvidenceDrawer
        onClose={() => setEvidenceSelection(null)}
        selection={evidenceSelection}
      />
    </div>
  );
}
