import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { ClockIcon, HistoryIcon, PlusIcon, PrinterIcon } from 'lucide-react';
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
import { Input } from '@/design-system/primitives/input';
import { Skeleton } from '@/design-system/primitives/skeleton';
import { Textarea } from '@/design-system/primitives/textarea';
import { KeyValueList, MetricGrid, Panel } from '@/design-system/workspace/panel';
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
  buildPresetDateInputs,
  collectionModeLabels,
  dateInputToEndIso,
  dateInputToStartIso,
} from './leadership-dashboard.model';
import { LeadershipDashboardView } from './leadership-dashboard-sections';
import { LeadershipEvidenceDrawer, type EvidenceSelection } from './leadership-evidence-drawer';

type Props = {
  canOperate: boolean;
  csrfToken: string | null;
};

const selectClass =
  'h-9 rounded-[var(--radius-control)] border border-border-default bg-surface-panel px-3 text-[13px] text-text-secondary outline-none transition-colors hover:border-[#b6c4d7] focus-visible:border-ring focus-visible:ring-[length:var(--focus-ring-width)] focus-visible:ring-ring/50';

export function LeadershipDashboardPage({ canOperate, csrfToken }: Props) {
  const queryClient = useQueryClient();
  const initialRange = buildPresetDateInputs(7);
  const [activePreset, setActivePreset] = useState<7 | 30 | null>(7);
  const [fromDate, setFromDate] = useState(initialRange.fromDate);
  const [toDate, setToDate] = useState(initialRange.toDate);
  const [granularity, setGranularity] = useState<'DAY' | 'WEEK'>('DAY');
  const [productId, setProductId] = useState('');
  const [surfaceId, setSurfaceId] = useState('');
  const [collectionMode, setCollectionMode] = useState<'' | 'MANUAL' | 'API' | 'BROWSER'>('');
  const [evidenceSelection, setEvidenceSelection] = useState<EvidenceSelection | null>(null);

  const [freezeOpen, setFreezeOpen] = useState(false);
  const [snapshotTitle, setSnapshotTitle] = useState('');
  const [snapshotKind, setSnapshotKind] = useState<ReportSnapshotKind>('WEEKLY');
  const [summaryNotes, setSummaryNotes] = useState('');
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const queryParams: LeadershipDashboardQueryParams = {
    period_from: dateInputToStartIso(fromDate),
    period_to: dateInputToEndIso(toDate),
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
          period_from: dateInputToStartIso(fromDate),
          period_to: dateInputToEndIso(toDate),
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
    setActivePreset(days);
    setFromDate(next.fromDate);
    setToDate(next.toDate);
    setGranularity(days > 14 ? 'WEEK' : 'DAY');
  }

  const selectedProductLabel =
    optionsQuery.data?.products.find((p) => p.id === productId)?.label ?? '公司总览';
  const selectedPlatformLabel =
    optionsQuery.data?.platforms.find((s) => s.id === surfaceId)?.label ?? '全部平台';

  return (
    <div className="space-y-6">
      <PageHeader
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Link
              className={buttonVariants({ variant: 'outline' })}
              to="/geo/dashboard/snapshots"
            >
              <ClockIcon aria-hidden="true" className="size-4" />
              冻结快照记录
            </Link>
            <Link
              className={buttonVariants({ variant: 'outline' })}
              search={{
                period_from: queryParams.period_from,
                period_to: queryParams.period_to,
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
            <Link
              className={buttonVariants({ variant: 'ghost', size: 'sm' })}
              to="/geo/observations"
            >
              <HistoryIcon aria-hidden="true" className="size-3.5" />
              历史观测（只读）
            </Link>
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
        eyebrow="VISIBILITY OVERVIEW"
        title="GEO 效果总览"
      />

      {feedback && <InlineBanner tone="success">{feedback}</InlineBanner>}
      {errorMsg && !freezeOpen && <InlineBanner tone="danger">{errorMsg}</InlineBanner>}

      <section
        aria-label="看板筛选"
        className="flex flex-wrap items-end justify-between gap-3 rounded-[var(--radius-panel)] border border-border-subtle bg-surface-panel p-4 shadow-[var(--shadow-panel)]"
      >
        <div className="flex flex-wrap items-end gap-2.5">
          <div className="space-y-1">
            <span className="block text-[11px] font-medium text-text-tertiary">产品视角</span>
            <select
              aria-label="产品视角"
              className={selectClass}
              onChange={(e) => setProductId(e.target.value)}
              value={productId}
            >
              <option value="">全部产品（公司总览）</option>
              {optionsQuery.data?.products.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1">
            <span className="block text-[11px] font-medium text-text-tertiary">搜索平台</span>
            <select
              aria-label="搜索平台"
              className={selectClass}
              onChange={(e) => setSurfaceId(e.target.value)}
              value={surfaceId}
            >
              <option value="">全部平台</option>
              {optionsQuery.data?.platforms.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1">
            <span className="block text-[11px] font-medium text-text-tertiary">采集方式</span>
            <select
              aria-label="采集方式"
              className={selectClass}
              onChange={(e) =>
                setCollectionMode(e.target.value as '' | 'MANUAL' | 'API' | 'BROWSER')
              }
              value={collectionMode}
            >
              <option value="">全部方式（分表展示）</option>
              <option value="MANUAL">人工录入</option>
              <option value="API">API 采集</option>
              <option value="BROWSER">浏览器采集</option>
            </select>
          </div>

          <div className="space-y-1">
            <span className="block text-[11px] font-medium text-text-tertiary">趋势粒度</span>
            <div className="inline-flex h-9 items-center rounded-[7px] bg-surface-raised p-1">
              {(['DAY', 'WEEK'] as const).map((mode) => (
                <button
                  aria-pressed={granularity === mode}
                  className={cn(
                    'rounded-[5px] px-2.5 py-1 text-xs font-medium transition-colors',
                    granularity === mode
                      ? 'bg-surface-panel text-text-primary shadow-[0_1px_4px_rgba(18,34,59,0.08)]'
                      : 'text-text-muted hover:text-text-primary',
                  )}
                  key={mode}
                  onClick={() => setGranularity(mode)}
                  type="button"
                >
                  {mode === 'DAY' ? '按日' : '按周'}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-end gap-2">
          <div className="inline-flex h-9 items-center rounded-[7px] bg-surface-raised p-1">
            {([7, 30] as const).map((days) => (
              <button
                aria-pressed={activePreset === days}
                className={cn(
                  'rounded-[5px] px-2.5 py-1 text-xs font-medium transition-colors',
                  activePreset === days
                    ? 'bg-surface-panel text-text-primary shadow-[0_1px_4px_rgba(18,34,59,0.08)]'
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

          <label className="space-y-1 text-[11px]">
            <span className="block font-medium text-text-tertiary">开始日期</span>
            <Input
              className="w-36"
              onChange={(e) => {
                setActivePreset(null);
                setFromDate(e.target.value);
              }}
              type="date"
              value={fromDate}
            />
          </label>

          <label className="space-y-1 text-[11px]">
            <span className="block font-medium text-text-tertiary">结束日期</span>
            <Input
              className="w-36"
              onChange={(e) => {
                setActivePreset(null);
                setToDate(e.target.value);
              }}
              type="date"
              value={toDate}
            />
          </label>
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
          onGranularityChange={setGranularity}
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
                    { label: '统计周期', value: `${fromDate} – ${toDate}` },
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
