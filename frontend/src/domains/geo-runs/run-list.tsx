import { createColumnHelper, metaHelper, rowPaginationFeature, tableFeatures, useTable } from '@tanstack/react-table';
import { useMemo } from 'react';
import { ColumnHeader } from '@/design-system/data-table/column-header';
import { EmptyTable } from '@/design-system/data-table/empty-table';
import { TableShell } from '@/design-system/data-table/table-shell';
import { TableSkeleton } from '@/design-system/data-table/table-skeleton';
import { Badge } from '@/design-system/primitives/badge';
import { Button } from '@/design-system/primitives/button';
import { MetadataDisclosure, MetadataList } from '@/design-system/primitives/metadata-disclosure';
import { resolveGeoTriggerTypeLabel } from '@/shared/ui-copy';
import {
  batchPrimaryLabels,
  batchStatusLabels,
  modeLabels,
  runCost,
  runPrimaryLabels,
  runStatusLabels,
  timestamp,
  type Batch,
  type Run,
} from './runs.model';

const features = tableFeatures({
  rowPaginationFeature,
  columnMeta: metaHelper<{ role: 'primary' | 'status' | 'metadata' | 'date' | 'actions' }>(),
});
function statusBadgeVariant(status: string): 'success' | 'destructive' | 'warning' | 'info' | 'secondary' {
  if (status === 'COMPLETED' || status === 'SUCCEEDED' || status === 'PARTIALLY_COMPLETED') return 'success';
  if (status === 'FAILED' || status === 'CANCELLED' || status === 'TIMED_OUT' || status === 'CANCELED') return 'destructive';
  if (status.includes('MANUAL') || status.includes('PARTIAL') || status.includes('REVIEW')) return 'warning';
  if (status === 'RUNNING' || status === 'PENDING' || status === 'QUEUED' || status === 'ANALYZING' || status === 'IN_PROGRESS') return 'info';
  return 'secondary';
}

const batchSkeletonRoles = ['primary', 'status', 'metadata', 'metadata', 'date', 'actions'] as const;

function BatchTable({
  items,
  loading = false,
  selected,
  onOpen,
}: {
  items: Batch[];
  loading?: boolean;
  selected?: string;
  onOpen: (batch: Batch) => void;
}) {
  const columns = useMemo(() => {
    const helper = createColumnHelper<typeof features, Batch>();
    return helper.columns([
      helper.accessor('plan_name', {
        header: '冻结计划 / 批次',
        meta: { role: 'primary' },
        cell: ({ row }) => (
          <div className="min-w-0 max-w-sm space-y-1.5">
            <Button
              className="h-auto max-w-full justify-start p-0 text-left"
              onClick={() => onOpen(row.original)}
              type="button"
              variant="link"
            >
              <span className="table-cell-ellipsis">{row.original.plan_name}</span>
            </Button>
            <MetadataDisclosure summary="技术详情" summaryMeta={`批次 ${row.id.slice(0, 8)}`}>
              <MetadataList
                items={[
                  { label: '批次 ID', value: row.id, mono: true, copyable: true },
                  { label: '触发类型（原始值）', value: row.original.trigger_type, mono: true },
                ]}
              />
            </MetadataDisclosure>
          </div>
        ),
      }),
      helper.accessor('status', {
        header: '状态 / 触发',
        meta: { role: 'status' },
        cell: ({ row, getValue }) => (
          <div className="space-y-1">
            <Badge variant={statusBadgeVariant(getValue())}>{batchStatusLabels[getValue()]}</Badge>
            <p className="text-xs text-text-secondary">
              {resolveGeoTriggerTypeLabel(row.original.trigger_type)} · 计划版本 {row.original.plan_revision ?? '临时配置'}
            </p>
          </div>
        ),
      }),
      helper.display({
        id: 'counts',
        header: '采样 / 人工 / 成功 / 失败',
        meta: { role: 'metadata' },
        cell: ({ row }) => (
          <span>
            {row.original.summary.requested_run_count} / {row.original.summary.pending_manual_count} /{' '}
            {row.original.summary.status_counts.completed} / {row.original.summary.status_counts.failed}
          </span>
        ),
      }),
      helper.display({
        id: 'cost',
        header: '已报告费用',
        meta: { role: 'metadata' },
        cell: ({ row }) => (
          <div>
            {row.original.summary.cost.known_costs.map((cost) => (
              <p key={cost.currency}>
                {cost.value} {cost.currency}
              </p>
            ))}
            <p className="text-xs text-text-muted">未知：{row.original.summary.cost.unknown_attempt_count} 次尝试</p>
          </div>
        ),
      }),
      helper.accessor('created_at', {
        header: '创建 / 开始 / 结束',
        meta: { role: 'date' },
        cell: ({ row, getValue }) => (
          <div className="space-y-1 text-xs">
            <p>{timestamp(getValue())}</p>
            <p>{timestamp(row.original.started_at)}</p>
            <p>{timestamp(row.original.finished_at)}</p>
          </div>
        ),
      }),
      helper.display({
        id: 'action',
        header: '主任务',
        meta: { role: 'actions' },
        cell: ({ row }) => (
          <Button onClick={() => onOpen(row.original)} type="button" variant="outline">
            {batchPrimaryLabels[row.original.primary_task]}
          </Button>
        ),
      }),
    ]);
  }, [onOpen]);
  const table = useTable({ features, columns, data: items, getRowId: (row) => row.id });
  return (
    <TableShell regionLabel="批次列表">
      <thead>
        {table.getHeaderGroups().map((group) => (
          <tr key={group.id}>
            {group.headers.map((header) => (
              <ColumnHeader key={header.id} role={header.column.columnDef.meta?.role ?? 'metadata'}>
                <table.FlexRender header={header} />
              </ColumnHeader>
            ))}
          </tr>
        ))}
      </thead>
      {loading ? (
        <TableSkeleton columnRoles={batchSkeletonRoles} />
      ) : !items.length ? (
        <EmptyTable kind="empty" colSpan={6} description="请调整筛选或从现有计划创建批次。" title="暂无匹配批次" />
      ) : (
        <tbody>
          {table.getRowModel().rows.map((row) => (
            <tr aria-selected={selected === row.id} key={row.id}>
              {row.getAllCells().map((cell) => (
                <td data-column-role={cell.column.columnDef.meta?.role} key={cell.id}>
                  <table.FlexRender cell={cell} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      )}
    </TableShell>
  );
}
function RunTable({
  items,
  loading = false,
  selected,
  onOpen,
}: {
  items: Run[];
  loading?: boolean;
  selected?: string;
  onOpen: (run: Run, edit?: boolean) => void;
}) {
  const columns = useMemo(() => {
    const helper = createColumnHelper<typeof features, Run>();
    return helper.columns([
      helper.display({
        id: 'prompt',
        header: '冻结问题',
        meta: { role: 'primary' },
        cell: ({ row }) => (
          <div className="min-w-0 max-w-sm">
            <Button
              className="h-auto max-w-full justify-start p-0 text-left"
              onClick={() => onOpen(row.original)}
              type="button"
              variant="link"
            >
              <span className="table-cell-ellipsis">{row.original.input_snapshot.prompt.prompt_text}</span>
            </Button>
            <p className="break-all text-xs text-text-muted">{row.original.id}</p>
            <p className="text-xs text-text-muted">
              采样 {row.original.repeat_index} · 尝试 {row.original.attempt_no}
              {row.original.is_latest_attempt ? '' : ' · 历史'}
            </p>
          </div>
        ),
      }),
      helper.display({
        id: 'profile',
        header: '观测面 / 方式',
        meta: { role: 'metadata' },
        cell: ({ row }) => (
          <div className="max-w-xs">
            <p className="table-cell-ellipsis">{row.original.input_snapshot.profile.surface.name}</p>
            <p className="text-xs">{modeLabels[row.original.input_snapshot.profile.collection_mode]}</p>
          </div>
        ),
      }),
      helper.accessor('status', {
        header: '状态 / 错误',
        meta: { role: 'status' },
        cell: ({ row, getValue }) => (
          <div className="space-y-1">
            <Badge variant={statusBadgeVariant(getValue())}>{runStatusLabels[getValue()]}</Badge>
            {row.original.error_code && (
              <p className="max-w-xs break-words text-xs text-danger">{row.original.error_code}</p>
            )}
          </div>
        ),
      }),
      helper.display({
        id: 'cost',
        header: '耗时 / 费用',
        meta: { role: 'metadata' },
        cell: ({ row }) => (
          <div className="text-xs">
            <p>{row.original.duration_ms === null ? '耗时未知' : `${row.original.duration_ms} ms`}</p>
            <p>{runCost(row.original)}</p>
          </div>
        ),
      }),
      helper.accessor('created_at', {
        header: '创建时间',
        meta: { role: 'date' },
        cell: ({ getValue }) => <time dateTime={getValue()}>{timestamp(getValue())}</time>,
      }),
      helper.display({
        id: 'action',
        header: '主任务',
        meta: { role: 'actions' },
        cell: ({ row }) => (
          <Button
            onClick={() =>
              onOpen(
                row.original,
                row.original.primary_task === 'ENTER_MANUAL_OBSERVATION' &&
                  row.original.available_actions.includes('ENTER_MANUAL_OBSERVATION'),
              )
            }
            type="button"
            variant="outline"
          >
            {runPrimaryLabels[row.original.primary_task]}
          </Button>
        ),
      }),
    ]);
  }, [onOpen]);
  const table = useTable({ features, columns, data: items, getRowId: (row) => row.id });
  return (
    <TableShell regionLabel="运行列表">
      <thead>
        {table.getHeaderGroups().map((group) => (
          <tr key={group.id}>
            {group.headers.map((header) => (
              <ColumnHeader key={header.id} role={header.column.columnDef.meta?.role ?? 'metadata'}>
                <table.FlexRender header={header} />
              </ColumnHeader>
            ))}
          </tr>
        ))}
      </thead>
      {loading ? (
        <TableSkeleton columnRoles={batchSkeletonRoles} />
      ) : !items.length ? (
        <EmptyTable kind="empty" colSpan={6} description="请调整筛选。" title="暂无匹配运行" />
      ) : (
        <tbody>
          {table.getRowModel().rows.map((row) => (
            <tr aria-selected={selected === row.id} key={row.id}>
              {row.getAllCells().map((cell) => (
                <td data-column-role={cell.column.columnDef.meta?.role} key={cell.id}>
                  <table.FlexRender cell={cell} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      )}
    </TableShell>
  );
}
export { BatchTable, RunTable };
