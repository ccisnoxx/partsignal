import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { ArrowLeftIcon, PrinterIcon } from 'lucide-react';

import { InlineBanner } from '@/design-system/feedback/inline-banner';
import { Button, buttonVariants } from '@/design-system/primitives/button';
import { Skeleton } from '@/design-system/primitives/skeleton';
import { BrandMark } from '@/design-system/workspace/panel';
import {
  leadershipDashboardQueryOptions,
  reportSnapshotDetailQueryOptions,
  type LeadershipDashboard,
  type LeadershipDashboardQueryParams,
} from './leadership-dashboard.api';
import {
  formatBusinessPeriodRange,
  formatShortDateTime,
} from './leadership-dashboard.model';
import { LeadershipDashboardView } from './leadership-dashboard-sections';

export type DashboardPrintSearch = LeadershipDashboardQueryParams & {
  snapshotId?: string;
};

export function LeadershipDashboardPrintPage({ search }: { search: DashboardPrintSearch }) {
  const isSnapshot = Boolean(search.snapshotId);
  const snapshotQuery = useQuery(
    reportSnapshotDetailQueryOptions(search.snapshotId ?? '', isSnapshot),
  );
  const liveQuery = useQuery({
    ...leadershipDashboardQueryOptions(search),
    enabled: !isSnapshot,
  });

  const payload = isSnapshot
    ? (snapshotQuery.data?.dashboard_payload as LeadershipDashboard | undefined)
    : liveQuery.data;

  const isLoading = isSnapshot ? snapshotQuery.isLoading : liveQuery.isLoading;
  const error = isSnapshot ? snapshotQuery.error : liveQuery.error;

  const snapshotScope = snapshotQuery.data?.filter_scope as
    | {
        period_from_date?: string | null;
        period_to_date?: string | null;
        timezone?: string | null;
      }
    | undefined;
  const activeTimezone = isSnapshot
    ? (snapshotScope?.timezone ?? payload?.timezone ?? 'Asia/Shanghai')
    : (search.timezone ?? payload?.timezone ?? 'Asia/Shanghai');
  const periodRangeLabel = isSnapshot && snapshotQuery.data
    ? formatBusinessPeriodRange({
        periodFromDate: snapshotScope?.period_from_date,
        periodToDate: snapshotScope?.period_to_date,
        periodFromIso: snapshotQuery.data.period_from,
        periodToIso: snapshotQuery.data.period_to,
        timezone: activeTimezone,
      })
    : payload
      ? formatBusinessPeriodRange({
          periodFromDate: search.period_from_date,
          periodToDate: search.period_to_date,
          periodFromIso: payload.period_from,
          periodToIso: payload.period_to,
          timezone: activeTimezone,
        })
      : null;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b-2 border-text-primary pb-5">
        <div className="flex items-center gap-3">
          <BrandMark />
          <div>
            <span className="block font-heading text-lg leading-none font-bold tracking-[-0.025em] text-text-primary">
              PartSignal
            </span>
            <span className="mt-1 block text-[11px] text-text-tertiary">
              GEO 效果监测报告
            </span>
          </div>
        </div>
        <div className="flex items-center gap-3">
          <div className="text-right text-xs leading-snug text-text-muted">
            <p className="font-medium text-text-secondary">
              {isSnapshot ? '冻结快照只读汇报' : '实时口径打印汇报'}
            </p>
            {periodRangeLabel && (
              <p className="mt-0.5 font-mono text-[11px] tabular-nums text-text-tertiary">
                {periodRangeLabel}
              </p>
            )}
          </div>
          <div className="geo-report-controls flex items-center gap-2 print:hidden">
            <Link
              className={buttonVariants({ size: 'sm', variant: 'outline' })}
              to={isSnapshot ? '/geo/dashboard/snapshots' : '/geo/dashboard'}
            >
              <ArrowLeftIcon aria-hidden="true" className="size-3.5" />
              返回
            </Link>
            <Button onClick={() => window.print()} size="sm" type="button">
              <PrinterIcon aria-hidden="true" className="size-3.5" />
              打印 / 导出 PDF
            </Button>
          </div>
        </div>
      </div>

      <header className="space-y-2.5">
        <h1 className="text-2xl font-bold tracking-[-0.025em] text-text-primary sm:text-[28px] sm:leading-tight">
          {isSnapshot && snapshotQuery.data
            ? `${snapshotQuery.data.title}（v${snapshotQuery.data.revision_no} 冻结快照）`
            : 'PartSignal GEO 效果总览汇报'}
        </h1>
        <p className="font-mono text-xs leading-relaxed tabular-nums text-text-muted">
          {isSnapshot && snapshotQuery.data
            ? `冻结版本 v${snapshotQuery.data.revision_no} · 统计周期 ${periodRangeLabel} · 数据截止 ${formatShortDateTime(snapshotQuery.data.data_cutoff_at, activeTimezone)} · 证据样本 ${snapshotQuery.data.evidence_run_count} 条`
            : payload
              ? `实时口径生成时间：${formatShortDateTime(payload.as_of, activeTimezone)} · 统计周期 ${periodRangeLabel}`
              : '正在准备汇报数据…'}
        </p>
        {isSnapshot && snapshotQuery.data?.summary_notes && (
          <p className="rounded-r-[var(--radius-control)] border-l-2 border-info-border bg-surface-raised px-4 py-2.5 text-xs leading-relaxed text-text-secondary">
            {snapshotQuery.data.summary_notes}
          </p>
        )}
      </header>

      {isLoading && (
        <div className="space-y-4">
          <Skeleton className="h-32" />
          <Skeleton className="h-64" />
        </div>
      )}
      {error && (
        <InlineBanner tone="danger">
          {error instanceof Error ? error.message : '加载打印视图失败'}
        </InlineBanner>
      )}
      {payload && <LeadershipDashboardView data={payload} isPrint />}

      <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-border-subtle pt-4 text-[11px] text-text-muted">
        <span>PartSignal · {isSnapshot ? '冻结报告只读' : '实时统计打印视图'}</span>
        <span>以上为真实观测统计结果，未采样与未知状态均已独立保留</span>
      </footer>
    </div>
  );
}
