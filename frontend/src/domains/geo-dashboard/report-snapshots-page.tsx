import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { ArrowLeftIcon, FileEditIcon, PrinterIcon } from 'lucide-react';
import { useState } from 'react';

import { InlineBanner } from '@/design-system/feedback/inline-banner';
import { PageHeader } from '@/design-system/layout/page-header';
import { pageEyebrows } from '@/shared/ui-copy';
import { Badge } from '@/design-system/primitives/badge';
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
import { EmptyState, Panel } from '@/design-system/workspace/panel';
import { cn } from '@/shared/lib/utils';
import {
  createReportSnapshot,
  dashboardKeys,
  reportSnapshotDetailQueryOptions,
  reportSnapshotsQueryOptions,
  type LeadershipDashboard,
} from './leadership-dashboard.api';
import {
  formatBusinessPeriodRange,
  formatShortDateTime,
  snapshotKindLabels,
} from './leadership-dashboard.model';
import { LeadershipDashboardView } from './leadership-dashboard-sections';
import { LeadershipEvidenceDrawer, type EvidenceSelection } from './leadership-evidence-drawer';

type Props = {
  canOperate: boolean;
  csrfToken: string | null;
};

export function ReportSnapshotsPage({ canOperate, csrfToken }: Props) {
  const queryClient = useQueryClient();
  const listQuery = useQuery(reportSnapshotsQueryOptions());
  const [selectedId, setSelectedId] = useState<string>('');
  const [correctionOpen, setCorrectionOpen] = useState(false);
  const [correctionReason, setCorrectionReason] = useState('');
  const [correctionNotes, setCorrectionNotes] = useState('');
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [evidenceSelection, setEvidenceSelection] = useState<EvidenceSelection | null>(null);

  const activeId = selectedId || listQuery.data?.items[0]?.id || '';
  const detailQuery = useQuery(reportSnapshotDetailQueryOptions(activeId, Boolean(activeId)));

  const reviseMutation = useMutation({
    mutationFn: async () => {
      if (!csrfToken) throw new Error('缺少 CSRF 令牌');
      if (!detailQuery.data) throw new Error('请先选择待更正的冻结快照');
      if (!correctionReason.trim()) throw new Error('请填写更正原因');
      const base = detailQuery.data;
      const scope = base.filter_scope as {
        bucket_granularity?: 'DAY' | 'WEEK';
        timezone?: string | null;
        period_from_date?: string | null;
        period_to_date?: string | null;
        product_id?: string | null;
        surface_id?: string | null;
        collection_mode?: 'MANUAL' | 'API' | 'BROWSER' | null;
      };
      const hasBusinessDates = Boolean(scope.period_from_date && scope.period_to_date);
      return createReportSnapshot(
        {
          report_kind: base.report_kind,
          title: base.title,
          ...(hasBusinessDates
            ? {
                period_from_date: scope.period_from_date,
                period_to_date: scope.period_to_date,
              }
            : {
                period_from: base.period_from,
                period_to: base.period_to,
              }),
          timezone: scope.timezone ?? 'Asia/Shanghai',
          bucket_granularity: scope.bucket_granularity ?? 'DAY',
          product_id: scope.product_id ?? null,
          surface_id: scope.surface_id ?? null,
          collection_mode: scope.collection_mode ?? null,
          summary_notes: correctionNotes.trim() || base.summary_notes,
          supersedes_snapshot_id: base.id,
          correction_reason: correctionReason.trim(),
        },
        csrfToken,
      );
    },
    onSuccess: async (created) => {
      setCorrectionOpen(false);
      setCorrectionReason('');
      setCorrectionNotes('');
      setErrorMsg(null);
      setFeedback(`已生成更正新版 v${created.revision_no}，旧版记录保持不可变留档。`);
      setSelectedId(created.id);
      await queryClient.invalidateQueries({ queryKey: dashboardKeys.snapshots });
    },
    onError: (err) => setErrorMsg(err instanceof Error ? err.message : '创建更正版本失败'),
  });

  const frozenPayload = detailQuery.data?.dashboard_payload as LeadershipDashboard | undefined;
  const detailScope = detailQuery.data?.filter_scope as
    | {
        timezone?: string | null;
        period_from_date?: string | null;
        period_to_date?: string | null;
      }
    | undefined;

  return (
    <div className="space-y-6">
      <PageHeader
        actions={
          <Link className={buttonVariants({ variant: 'outline' })} to="/geo/dashboard">
            <ArrowLeftIcon aria-hidden="true" className="size-4" />
            返回实时看板
          </Link>
        }
        description="保留每次汇报时的口径、数字与证据，后续补录不会改写已冻结版本；如需更正，请基于旧版创建带理由的新版本。"
        eyebrow={pageEyebrows.frozenReports}
        title="冻结周报与历史快照"
      />

      {feedback && <InlineBanner tone="success">{feedback}</InlineBanner>}
      {errorMsg && !correctionOpen && <InlineBanner tone="danger">{errorMsg}</InlineBanner>}

      <div className="grid items-start gap-5 lg:grid-cols-[22.5rem_minmax(0,1fr)]">
        <Panel
          action={
            listQuery.data ? (
              <Badge variant="secondary">共 {listQuery.data.items.length} 份</Badge>
            ) : undefined
          }
          flush
          title="已冻结报告"
        >
          {listQuery.isLoading ? (
            <div className="space-y-2 p-4">
              <Skeleton className="h-16 rounded-[var(--radius-control)]" />
              <Skeleton className="h-16 rounded-[var(--radius-control)]" />
            </div>
          ) : listQuery.isError ? (
            <div className="p-4">
              <InlineBanner tone="danger">
                {listQuery.error instanceof Error ? listQuery.error.message : '读取快照列表失败'}
              </InlineBanner>
            </div>
          ) : (listQuery.data?.items.length ?? 0) === 0 ? (
            <EmptyState
              action={
                <Link className={buttonVariants({ variant: 'default' })} to="/geo/dashboard">
                  前往效果总览
                </Link>
              }
              description="可在效果总览页面点击“冻结周报快照”生成首份不可变汇报定稿。"
              title="尚无冻结快照"
            />
          ) : (
            <ul className="divide-y divide-border-subtle">
              {listQuery.data?.items.map((snap) => {
                const selected = snap.id === activeId;
                return (
                  <li key={snap.id}>
                    <button
                      aria-current={selected ? 'true' : undefined}
                      className={cn(
                        'relative w-full px-5 py-3.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-inset focus-visible:ring-ring/50',
                        selected ? 'bg-surface-selected/75' : 'hover:bg-surface-hover',
                      )}
                      onClick={() => {
                        setSelectedId(snap.id);
                        setCorrectionOpen(false);
                      }}
                      type="button"
                    >
                      {selected && (
                        <span
                          aria-hidden="true"
                          className="absolute inset-y-2 left-0 w-[3px] rounded-r-full bg-primary"
                        />
                      )}
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-[13px] font-semibold text-text-primary">
                          {snap.title}
                        </span>
                        <Badge
                          dot
                          variant={snap.revision_no > 1 ? 'success' : selected ? 'info' : 'secondary'}
                        >
                          v{snap.revision_no}
                          {snap.revision_no > 1 ? ' · 更正版' : ' · 已冻结'}
                        </Badge>
                      </div>
                      <p className="mt-1 text-xs text-text-secondary">
                        {snapshotKindLabels[snap.report_kind] ?? snap.report_kind} · 证据{' '}
                        <span className="tabular-nums">{snap.evidence_run_count}</span> 条
                      </p>
                      <p className="mt-0.5 font-mono text-[11px] tabular-nums text-text-muted">
                        截止 {formatShortDateTime(snap.data_cutoff_at)} · {snap.created_by_name ?? '系统'}
                      </p>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </Panel>

        <section className="min-w-0 space-y-5">
          {detailQuery.isLoading && activeId && (
            <Skeleton className="h-56 rounded-[var(--radius-panel)]" />
          )}

          {detailQuery.data && (
            <Panel
              action={
                <div className="flex flex-wrap items-center gap-2">
                  <Link
                    className={buttonVariants({ size: 'sm', variant: 'default' })}
                    search={{ snapshotId: detailQuery.data.id }}
                    to="/geo/dashboard/print"
                  >
                    <PrinterIcon aria-hidden="true" className="size-3.5" />
                    打印此快照
                  </Link>
                  {canOperate && (
                    <Button
                      onClick={() => {
                        setErrorMsg(null);
                        setCorrectionNotes(detailQuery.data?.summary_notes ?? '');
                        setCorrectionOpen(true);
                      }}
                      size="sm"
                      type="button"
                      variant="outline"
                    >
                      <FileEditIcon aria-hidden="true" className="size-3.5" />
                      基于此版创建更正新版
                    </Button>
                  )}
                </div>
              }
              title={
                <span className="flex flex-wrap items-center gap-2">
                  <span>{detailQuery.data.title}</span>
                  <Badge dot variant="info">
                    v{detailQuery.data.revision_no} · 冻结只读
                  </Badge>
                </span>
              }
            >
              <div className="space-y-4">
                <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <div className="rounded-[var(--radius-control)] border border-border-subtle/80 bg-surface-raised/50 px-3 py-2">
                    <dt className="text-[11px] text-text-tertiary">统计周期</dt>
                    <dd className="mt-1 font-mono text-xs font-medium text-text-primary">
                      {formatBusinessPeriodRange({
                        periodFromDate: detailScope?.period_from_date,
                        periodToDate: detailScope?.period_to_date,
                        periodFromIso: detailQuery.data.period_from,
                        periodToIso: detailQuery.data.period_to,
                        timezone: detailScope?.timezone ?? frozenPayload?.timezone,
                      })}
                    </dd>
                  </div>
                  <div className="rounded-[var(--radius-control)] border border-border-subtle/80 bg-surface-raised/50 px-3 py-2">
                    <dt className="text-[11px] text-text-tertiary">数据截止</dt>
                    <dd className="mt-1 font-mono text-xs font-medium tabular-nums text-text-primary">
                      {formatShortDateTime(detailQuery.data.data_cutoff_at)}
                    </dd>
                  </div>
                  <div className="rounded-[var(--radius-control)] border border-border-subtle/80 bg-surface-raised/50 px-3 py-2">
                    <dt className="text-[11px] text-text-tertiary">证据样本</dt>
                    <dd className="mt-1 text-xs font-semibold tabular-nums text-text-primary">
                      {detailQuery.data.evidence_run_count} 条
                    </dd>
                  </div>
                  <div className="rounded-[var(--radius-control)] border border-border-subtle/80 bg-surface-raised/50 px-3 py-2">
                    <dt className="text-[11px] text-text-tertiary">创建人</dt>
                    <dd className="mt-1 text-xs font-medium text-text-primary">
                      {detailQuery.data.created_by_name ?? '系统'}
                    </dd>
                  </div>
                </dl>

                {detailQuery.data.correction_reason && (
                  <InlineBanner title="更正原因" tone="warning">
                    {detailQuery.data.correction_reason}
                  </InlineBanner>
                )}

                {detailQuery.data.summary_notes && (
                  <div className="rounded-r-[var(--radius-control)] border-l-2 border-info-border bg-surface-raised/65 px-4 py-2.5 text-xs leading-relaxed text-text-secondary">
                    <span className="font-medium text-text-primary">本期摘要：</span>
                    {detailQuery.data.summary_notes}
                  </div>
                )}
              </div>
            </Panel>
          )}

          {frozenPayload && (
            <LeadershipDashboardView
              data={frozenPayload}
              onInspectEvidence={setEvidenceSelection}
            />
          )}
        </section>
      </div>

      {canOperate && detailQuery.data && (
        <Dialog onOpenChange={setCorrectionOpen} open={correctionOpen}>
          <DialogContent className="sm:max-w-2xl">
            <DialogHeader>
              <DialogTitle>创建报告更正版本</DialogTitle>
              <DialogDescription>
                保留原始冻结快照不可变，并说明新版本更正原因与更新后的汇报摘要。
              </DialogDescription>
            </DialogHeader>
            {errorMsg && <InlineBanner tone="danger">{errorMsg}</InlineBanner>}
            <div className="space-y-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="space-y-1.5 text-xs">
                  <span className="font-medium text-text-secondary">原始报告</span>
                  <Input
                    readOnly
                    value={`${detailQuery.data.title} · v${detailQuery.data.revision_no}`}
                  />
                </label>
                <label className="space-y-1.5 text-xs">
                  <span className="font-medium text-text-secondary">新版本</span>
                  <Input readOnly value={`v${detailQuery.data.revision_no + 1}`} />
                </label>
              </div>
              <label className="block space-y-1.5 text-xs">
                <span className="font-medium text-text-secondary">
                  更正原因 <span className="text-danger">*</span>
                </span>
                <Textarea
                  className="min-h-24"
                  onChange={(e) => setCorrectionReason(e.target.value)}
                  placeholder="例如：补录上周三遗漏的 5 条元宝观测证据"
                  value={correctionReason}
                />
                <span className="block text-[11px] text-text-muted">
                  说明更正内容及其依据，原 v{detailQuery.data.revision_no} 不会被覆盖。
                </span>
              </label>
              <label className="block space-y-1.5 text-xs">
                <span className="font-medium text-text-secondary">更新摘要（可选）</span>
                <Textarea
                  className="min-h-24"
                  onChange={(e) => setCorrectionNotes(e.target.value)}
                  placeholder="留空则沿用上一版本摘要"
                  value={correctionNotes}
                />
              </label>
            </div>
            <DialogFooter>
              <Button onClick={() => setCorrectionOpen(false)} type="button" variant="outline">
                取消
              </Button>
              <Button
                disabled={reviseMutation.isPending}
                onClick={() => reviseMutation.mutate()}
                type="button"
              >
                {reviseMutation.isPending ? '正在生成新版…' : '生成更正新版'}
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
