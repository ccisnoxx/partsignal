import { useQuery, useQueryClient } from '@tanstack/react-query';
import { RefreshCwIcon } from 'lucide-react';
import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { TablePagination } from '@/design-system/data-table/table-pagination';
import { InlineBanner } from '@/design-system/feedback/inline-banner';
import { PageHeader } from '@/design-system/layout/page-header';
import { SegmentedFilter } from '@/design-system/layout/segmented-filter';
import { SubNavTabs } from '@/design-system/layout/sub-nav-tabs';
import { Badge } from '@/design-system/primitives/badge';
import { Button } from '@/design-system/primitives/button';
import { cn } from '@/shared/lib/utils';
import { AppLink } from '@/shared/router/app-link';
import { navigationCopy, pageEyebrows } from '@/shared/ui-copy';
import { BatchCreate } from './batch-create';
import { ManualEditor } from './manual-editor';
import {
  batchDetailOptions,
  batchListOptions,
  runDetailOptions,
  runKeys,
  runListOptions,
  RunRequestError,
} from './runs.api';
import { batchStatusLabels, runSearchSchema, type Batch, type Run, type RunSearch } from './runs.model';
import { BatchSummary, RunDetail } from './run-detail';
import { RunRetry } from './run-retry';
import { RunCancel } from './run-cancel';
import { RunReview } from './run-review';
import { RunReanalysis } from './run-reanalysis';
import { RunFilters } from './run-filters';
import { BatchTable, RunTable } from './run-list';

type Props = {
  search: RunSearch;
  csrfToken: string | null;
  onSearchChange: (next: RunSearch, replace?: boolean, ignoreBlocker?: boolean) => void;
};
function RunsPage({ search, csrfToken, onSearchChange }: Props) {
  const client = useQueryClient();
  const runs = search.view === 'runs';
  const batches = useQuery(batchListOptions(search, !runs));
  const runList = useQuery(runListOptions(search, runs));
  const batch = useQuery(batchDetailOptions(search.batch_id ?? '', Boolean(search.batch_id)));
  const detail = useQuery(runDetailOptions(search.run_id ?? '', Boolean(search.run_id && !search.edit)));
  const [message, setMessage] = useState('');
  const focusReturn = useRef<HTMLElement | null>(null);
  const change = useCallback(
    (patch: Record<string, unknown>) => onSearchChange(runSearchSchema.parse({ ...search, ...patch })),
    [search, onSearchChange],
  );
  const openBatch = useCallback(
    (item: Batch) => {
      if (document.activeElement instanceof HTMLElement) focusReturn.current = document.activeElement;
      change({
        view: 'runs',
        batch_id: item.id,
        run_id: undefined,
        edit: undefined,
        page: 1,
        q: undefined,
        status: undefined,
      });
    },
    [change],
  );
  const openRun = useCallback(
    (item: Run, edit?: boolean) => {
      if (document.activeElement instanceof HTMLElement) focusReturn.current = document.activeElement;
      change({ run_id: item.id, edit: edit ? 1 : undefined, create: undefined });
    },
    [change],
  );
  function closeRun() {
    change({ run_id: undefined, edit: undefined });
    queueMicrotask(() => {
      if (focusReturn.current?.isConnected) focusReturn.current.focus({ preventScroll: true });
    });
  }
  const currentNavigation = useRef({ search, onSearchChange });
  useLayoutEffect(() => {
    currentNavigation.current = { search, onSearchChange };
  }, [search, onSearchChange]);
  const submitted = useCallback(
    (id: string) => {
      setMessage('原始回答和证据已冻结；采集完成，分析与复核进度以服务端投影为准。');
      void client.invalidateQueries({
        queryKey: runKeys.root(),
        refetchType: 'active',
        predicate: (query) => query.queryKey[2] !== 'manual',
      });
      const current = currentNavigation.current;
      current.onSearchChange(runSearchSchema.parse({ ...current.search, run_id: id, edit: undefined }), true, true);
    },
    [client],
  );
  const list = runs ? runList : batches;
  const total = list.data?.total;
  const size = search.page_size ?? 20;
  const blocked =
    detail.error instanceof RunRequestError &&
    (detail.error.status === 401 || detail.error.status === 403 || detail.error.status === 404);
  const hasSidePanel = Boolean(search.create || search.run_id);

  return (
    <section aria-labelledby="runs-title" className="@container min-w-0 space-y-5">
      <PageHeader
        actions={
          <>
            <Button onClick={() => void list.refetch()} size="sm" type="button" variant="outline">
              <RefreshCwIcon aria-hidden="true" className="size-3.5" />
              <span>刷新列表</span>
            </Button>
            <Button onClick={() => change({ create: 1, run_id: undefined, edit: undefined })} type="button">
              创建运行批次
            </Button>
          </>
        }
        description="回答级采集批次、API 自动采集、人工录入与不可变采集证据。"
        eyebrow={pageEyebrows.geoRuns}
        title="采集运行"
        titleId="runs-title"
      />
      {message && <InlineBanner tone="success">{message}</InlineBanner>}
      <SubNavTabs
        ariaLabel={navigationCopy.subNav.geoRuns.ariaLabel}
        items={[
          {
            key: 'batches',
            active: !runs,
            render: (props) => (
              <AppLink
                href="/geo/runs"
                onClick={(event) => {
                  if (!event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
                    event.preventDefault();
                    change({ view: undefined, batch_id: undefined, status: undefined, page: 1 });
                  }
                }}
                {...props}
              >
                {navigationCopy.subNav.geoRuns.batches}
              </AppLink>
            ),
          },
          {
            key: 'runs',
            active: runs,
            render: (props) => (
              <AppLink
                href="/geo/runs?view=runs"
                onClick={(event) => {
                  if (!event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
                    event.preventDefault();
                    change({ view: 'runs', page: 1 });
                  }
                }}
                {...props}
              >
                {navigationCopy.subNav.geoRuns.runs}
              </AppLink>
            ),
          },
          {
            key: 'observations',
            active: false,
            render: (props) => (
              <AppLink href="/geo/observations" {...props}>
                {navigationCopy.subNav.geoRuns.observations}
              </AppLink>
            ),
          },
        ]}
      />

      {runs && (
        <SegmentedFilter
          ariaLabel={navigationCopy.subNav.geoRunQuickFilters.ariaLabel}
          items={[
            {
              key: 'all',
              label: navigationCopy.subNav.geoRunQuickFilters.all,
              active: !search.status,
              onSelect: () => change({ view: 'runs', status: undefined, page: 1 }),
            },
            {
              key: 'PENDING',
              label: navigationCopy.subNav.geoRunQuickFilters.pending,
              active: search.status === 'PENDING',
              onSelect: () => change({ view: 'runs', status: 'PENDING', page: 1 }),
            },
            {
              key: 'RUNNING',
              label: navigationCopy.subNav.geoRunQuickFilters.running,
              active: search.status === 'RUNNING',
              onSelect: () => change({ view: 'runs', status: 'RUNNING', page: 1 }),
            },
            {
              key: 'NEEDS_REVIEW',
              label: navigationCopy.subNav.geoRunQuickFilters.needsReview,
              active: search.status === 'NEEDS_REVIEW',
              onSelect: () => change({ view: 'runs', status: 'NEEDS_REVIEW', page: 1 }),
            },
            {
              key: 'COMPLETED',
              label: navigationCopy.subNav.geoRunQuickFilters.completed,
              active: search.status === 'COMPLETED',
              onSelect: () => change({ view: 'runs', status: 'COMPLETED', page: 1 }),
            },
            {
              key: 'FAILED',
              label: navigationCopy.subNav.geoRunQuickFilters.failed,
              active: search.status === 'FAILED',
              onSelect: () => change({ view: 'runs', status: 'FAILED', page: 1 }),
            },
            {
              key: 'BUDGET_BLOCKED',
              label: navigationCopy.subNav.geoRunQuickFilters.budgetBlocked,
              active: search.status === 'BUDGET_BLOCKED',
              onSelect: () => change({ view: 'runs', status: 'BUDGET_BLOCKED', page: 1 }),
            },
            {
              key: 'CANCELLED',
              label: navigationCopy.subNav.geoRunQuickFilters.cancelled,
              active: search.status === 'CANCELLED',
              onSelect: () => change({ view: 'runs', status: 'CANCELLED', page: 1 }),
            },
          ]}
        />
      )}

      <div className={cn('grid min-w-0 items-start gap-5', hasSidePanel && '@[60rem]:grid-cols-[minmax(0,1fr)_34rem]')}>
        <div className="min-w-0 space-y-4">
          <RunFilters key={`${search.view ?? 'batches'}:${search.q ?? ''}`} onChange={onSearchChange} search={search} />
          {search.batch_id && (
            <section
              aria-label="选中批次"
              className="min-w-0 space-y-3 rounded-xl border border-info-border bg-info-surface/40 p-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <h2 className="type-section-title break-all">批次 {search.batch_id}</h2>
                  {batch.data && (
                    <Badge variant="info">{batchStatusLabels[batch.data.workflow.status]}</Badge>
                  )}
                </div>
                <Button onClick={() => change({ batch_id: undefined, page: 1 })} size="sm" type="button" variant="outline">
                  查看全部运行
                </Button>
              </div>
              {batch.isPending && <p className="text-xs text-text-secondary" role="status">读取批次摘要…</p>}
              {batch.error && <ReadFailure error={batch.error} onRetry={() => void batch.refetch()} />}
              {batch.data && (
                <>
                  <p className="text-sm text-text-secondary">
                    {batch.data.batch.plan_snapshot.name} · {batchStatusLabels[batch.data.workflow.status]}
                  </p>
                  <BatchSummary summary={batch.data.summary} />
                </>
              )}
            </section>
          )}
          {list.isFetching && (
            <p className="text-xs text-text-secondary" role="status">
              {list.data ? '正在刷新列表…' : '正在读取列表…'}
            </p>
          )}
          {list.error && (
            <ReadFailure error={list.error} onRetry={() => void list.refetch()} retained={Boolean(list.data)} />
          )}
          {list.isPending && !list.data ? (
            runs ? (
              <RunTable items={[]} loading onOpen={openRun} selected={search.run_id} />
            ) : (
              <BatchTable items={[]} loading onOpen={openBatch} selected={search.batch_id} />
            )
          ) : runs ? (
            runList.data && <RunTable items={runList.data.items} onOpen={openRun} selected={search.run_id} />
          ) : (
            batches.data && <BatchTable items={batches.data.items} onOpen={openBatch} selected={search.batch_id} />
          )}
          {total !== undefined && (
            <TablePagination
              onPageIndexChange={(index) => change({ page: index + 1 })}
              onPageSizeChange={(size) => change({ page_size: size, page: 1 })}
              pageCount={Math.ceil(total / size)}
              pageIndex={(search.page ?? 1) - 1}
              pageSize={size}
              totalItems={total}
            />
          )}
        </div>

        {hasSidePanel && (
          <aside className="min-w-0 space-y-4 rounded-xl border border-border-default bg-surface-panel p-4 shadow-[var(--shadow-raised)] @[60rem]:sticky @[60rem]:top-20 @[60rem]:max-h-[calc(100vh-6rem)] @[60rem]:overflow-y-auto">
            {search.create && (
              <BatchCreate
                key={search.plan_id ?? 'unselected'}
                planId={search.plan_id}
                onPlanChange={(id) => change({ plan_id: id, batch_id: undefined, page: 1 })}
                csrfToken={csrfToken}
                onClose={() => change({ create: undefined })}
                onCreated={(id, planId) => {
                  setMessage('批次已创建；采集方式与执行状态以服务端投影为准。');
                  currentNavigation.current.onSearchChange(
                    runSearchSchema.parse({ view: 'runs', batch_id: id, plan_id: planId }),
                    true,
                    true,
                  );
                }}
              />
            )}
            {search.run_id && (
              <div className="min-w-0 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-subtle pb-3">
                  <span className="type-label text-text-secondary">
                    {search.edit ? '人工录入工作区' : '运行详情与证据'}
                  </span>
                  <Button onClick={closeRun} size="sm" type="button" variant="outline">
                    关闭运行详情
                  </Button>
                </div>
                {search.edit ? (
                  <ManualEditor
                    csrfToken={csrfToken}
                    key={search.run_id}
                    onClose={() => change({ edit: undefined })}
                    onSubmitted={submitted}
                    runId={search.run_id}
                  />
                ) : (
                  <>
                    {detail.isPending && <p className="text-xs text-text-secondary" role="status">读取运行详情…</p>}
                    {detail.error && (
                      <ReadFailure
                        error={detail.error}
                        onRetry={() => void detail.refetch()}
                        retained={Boolean(detail.data)}
                      />
                    )}
                    {detail.data && (
                      <RunDetail
                        blocked={blocked}
                        reviewControl={<>
                          <RunReview blocked={Boolean(detail.error) || detail.isFetching} csrfToken={csrfToken} detail={detail.data} readError={detail.error} />
                          <RunReanalysis
                            key={detail.data.run.id}
                            detail={detail.data}
                            csrfToken={csrfToken}
                            blocked={Boolean(detail.error) || detail.isFetching}
                            readError={detail.error}
                          />
                        </>}
                        cancelControl={<RunCancel key={detail.data.run.id} detail={detail.data} csrfToken={csrfToken} blocked={Boolean(detail.error) || detail.isFetching} readError={detail.error} />}
                        retryControl={<RunRetry
                          blocked={Boolean(detail.error) || detail.isFetching}
                          csrfToken={csrfToken}
                          detail={detail.data}
                          onCreated={(id) => {
                            setMessage('已显式创建新尝试，原尝试保留。');
                            const current = currentNavigation.current;
                            if (current.search.run_id === detail.data.run.id)
                              current.onSearchChange(runSearchSchema.parse({ ...current.search, run_id: id, edit: undefined }), true);
                          }}
                        />}
                        detail={detail.data}
                        key={detail.data.run.id}
                        onEdit={() => change({ edit: 1 })}
                        onRefreshEvidence={() => void detail.refetch()}
                        onSelectAttempt={(id) => change({ run_id: id, edit: undefined })}
                      />
                    )}
                  </>
                )}
              </div>
            )}
          </aside>
        )}
      </div>
    </section>
  );
}
function ReadFailure({
  error,
  onRetry,
  retained = false,
}: {
  error: unknown;
  onRetry: () => void;
  retained?: boolean;
}) {
  const unrecoverable =
    error instanceof RunRequestError && (error.status === 401 || error.status === 403 || error.status === 404);
  return (
    <InlineBanner
      actions={
        unrecoverable ? undefined : (
          <Button onClick={onRetry} size="sm" type="button" variant="outline">
            重试读取
          </Button>
        )
      }
      tone="danger"
    >
      <span>
        {retained ? '刷新失败，保留上次读取结果：' : '读取失败：'}
        {error instanceof Error ? error.message : '未知错误'}
      </span>
      {unrecoverable && <span className="ml-1">当前资源不可访问，请返回列表或关闭详情。</span>}
    </InlineBanner>
  );
}
export { RunsPage };
