import { SearchIcon, XIcon } from 'lucide-react';
import { useState } from 'react';

import { Button } from '@/design-system/primitives/button';
import { Input } from '@/design-system/primitives/input';
import { EmptyState, Panel } from '@/design-system/workspace/panel';
import { cn } from '@/shared/lib/utils';
import type { LeadershipDashboard } from './leadership-dashboard.api';
import type { EvidenceSelection } from './leadership-evidence-drawer';

export type MatrixFilterMode = 'ALL' | 'GAP_OR_MISSED' | 'ATTENTION';

type MatrixRow = LeadershipDashboard['question_platform_matrix'][number];
type MatrixCell = MatrixRow['cells'][number];

export function inferMatrixCellStatus(cell: MatrixCell) {
  return (
    cell.cell_status ??
    (cell.valid_count > 0
      ? cell.mention_hit_count > 0
        ? 'HIT'
        : 'MISSED'
      : cell.needs_review_count > 0
        ? 'NEEDS_REVIEW'
        : cell.failed_count > 0
          ? 'FAILED'
          : 'UNSAMPLED')
  );
}

type Props = {
  activeSurfaceId?: string;
  filterMode: MatrixFilterMode;
  id?: string;
  isPrint?: boolean;
  onFilterModeChange: (next: MatrixFilterMode) => void;
  onInspectEvidence?: (selection: EvidenceSelection) => void;
  rows: readonly MatrixRow[];
};

export function LeadershipQuestionMatrixPanel({
  activeSurfaceId,
  filterMode,
  id,
  isPrint = false,
  onFilterModeChange,
  onInspectEvidence,
  rows,
}: Props) {
  const [keyword, setKeyword] = useState('');
  const normalizedKeyword = keyword.trim().toLowerCase();

  const statusFilteredRows =
    isPrint || filterMode === 'ALL'
      ? rows
      : rows.filter((row) =>
          row.cells.some((cell) => {
            const status = inferMatrixCellStatus(cell);
            if (filterMode === 'GAP_OR_MISSED') {
              return status === 'MISSED' || status === 'UNSAMPLED' || status === 'UNMONITORED';
            }
            return (
              status === 'NEEDS_REVIEW' ||
              status === 'FAILED' ||
              cell.needs_review_count > 0 ||
              cell.failed_count > 0
            );
          }),
        );

  const visibleRows =
    isPrint || !normalizedKeyword
      ? statusFilteredRows
      : statusFilteredRows.filter((row) => row.prompt_text.toLowerCase().includes(normalizedKeyword));

  return (
    <div className="scroll-mt-16" id={id}>
      <Panel
        action={
          !isPrint && rows.length > 0 ? (
            <div
              aria-label="按覆盖状态筛选矩阵问题"
              className="inline-flex items-center rounded-[var(--radius-control)] border border-border-subtle bg-surface-raised p-0.5"
              role="group"
            >
              {(
                [
                  { key: 'ALL', label: '全部' },
                  { key: 'GAP_OR_MISSED', label: '缺口/未命中' },
                  { key: 'ATTENTION', label: '待判/异常' },
                ] as const
              ).map((tab) => (
                <button
                  aria-pressed={filterMode === tab.key}
                  className={cn(
                    'rounded-[5px] px-2 py-0.5 text-[11px] font-medium transition-[color,background-color,box-shadow] duration-150',
                    filterMode === tab.key
                      ? 'bg-surface-control-active text-text-primary shadow-[var(--shadow-panel)] ring-1 ring-border-subtle/80'
                      : 'text-text-muted hover:text-text-primary',
                  )}
                  key={tab.key}
                  onClick={() => onFilterModeChange(tab.key)}
                  type="button"
                >
                  {tab.label}
                </button>
              ))}
            </div>
          ) : undefined
        }
        description={
          isPrint ? '未采样与已采未命中分别保留' : '点击已采样单元格查看原始回答与引用证据'
        }
        title="核心问题 × 平台覆盖矩阵"
      >
        {rows.length === 0 ? (
          <EmptyState
            className="py-10"
            description="当前筛选周期内尚未生成核心问题与平台的覆盖矩阵。"
            title="暂无矩阵数据"
          />
        ) : (
          <div className="space-y-3">
            {!isPrint && rows.length > 2 && (
              <div className="relative">
                <SearchIcon
                  aria-hidden="true"
                  className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-text-tertiary"
                />
                <Input
                  aria-label="搜索矩阵核心问题"
                  className="h-8 pr-8 pl-8 text-xs md:h-8 md:text-xs"
                  onChange={(e) => setKeyword(e.target.value)}
                  placeholder="筛选核心问题关键词…"
                  value={keyword}
                />
                {keyword && (
                  <button
                    aria-label="清空问题筛选词"
                    className="absolute top-1/2 right-2 -translate-y-1/2 rounded p-0.5 text-text-tertiary hover:text-text-primary"
                    onClick={() => setKeyword('')}
                    type="button"
                  >
                    <XIcon aria-hidden="true" className="size-3.5" />
                  </button>
                )}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-text-muted">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                <span className="inline-flex items-center gap-1.5">
                  <span aria-hidden="true" className="size-2.5 rounded-[3px] border border-success-border bg-success-surface" />
                  命中
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span aria-hidden="true" className="size-2.5 rounded-[3px] border border-border-default bg-surface-raised" />
                  已采未命中
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span aria-hidden="true" className="size-2.5 rounded-[3px] border border-warning-border bg-warning-surface" />
                  待判断
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span aria-hidden="true" className="size-2.5 rounded-[3px] border border-danger-border bg-danger-surface" />
                  异常
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span aria-hidden="true" className="size-2.5 rounded-[3px] bg-neutral-surface" />
                  未采样/未监测
                </span>
              </div>
              {(filterMode !== 'ALL' || normalizedKeyword) && (
                <span className="tabular-nums text-text-tertiary">
                  匹配 {visibleRows.length} / {rows.length} 题
                </span>
              )}
            </div>

            {visibleRows.length === 0 ? (
              <div className="flex flex-col items-center gap-2.5 rounded-[var(--radius-control)] border border-dashed border-border-default bg-surface-raised/40 px-4 py-8 text-center">
                <p className="text-xs text-text-muted">当前状态下暂无匹配的核心问题。</p>
                <Button
                  onClick={() => {
                    onFilterModeChange('ALL');
                    setKeyword('');
                  }}
                  size="xs"
                  type="button"
                  variant="outline"
                >
                  显示全部问题
                </Button>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-border-subtle text-[11px] text-text-tertiary">
                      <th className="py-2 pr-2.5 font-medium">核心问题</th>
                      {rows[0]?.cells.map((cell) => (
                        <th
                          className={cn(
                            'px-1 py-2 text-center font-medium whitespace-nowrap',
                            activeSurfaceId === cell.surface_id && 'font-semibold text-primary',
                          )}
                          key={cell.surface_id}
                        >
                          {cell.platform_name}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border-subtle">
                    {visibleRows.map((row) => (
                      <tr className="transition-colors hover:bg-surface-hover/55" key={row.prompt_variant_id}>
                        <td className="min-w-[8.5rem] py-2.5 pr-2.5 leading-snug font-medium text-text-primary">
                          {row.prompt_text}
                        </td>
                        {row.cells.map((cell) => {
                          const runIds = cell.run_ids ?? [];
                          const clickable = Boolean(onInspectEvidence && runIds.length > 0 && !isPrint);
                          const inferredStatus = inferMatrixCellStatus(cell);
                          const nonSampled =
                            inferredStatus === 'UNMONITORED' || inferredStatus === 'UNSAMPLED';
                          const cellTone =
                            inferredStatus === 'HIT'
                              ? 'border border-success-border/75 bg-success-surface text-success hover:brightness-95'
                              : inferredStatus === 'NEEDS_REVIEW'
                                ? 'border border-warning-border/75 bg-warning-surface text-warning hover:brightness-95'
                                : inferredStatus === 'FAILED'
                                  ? 'border border-danger-border/75 bg-danger-surface text-danger hover:brightness-95'
                                  : inferredStatus === 'MISSED'
                                    ? 'border border-border-subtle bg-surface-raised text-text-secondary hover:bg-neutral-surface'
                                    : 'bg-neutral-surface text-text-muted';
                          const primaryCellText =
                            inferredStatus === 'NEEDS_REVIEW'
                              ? `待判断 ${cell.needs_review_count}`
                              : inferredStatus === 'FAILED'
                                ? `异常 ${cell.failed_count}`
                                : `提及 ${cell.mention_hit_count}/${cell.valid_count}`;
                          const secondaryNote = [
                            `引用 ${cell.citation_hit_count}`,
                            inferredStatus !== 'NEEDS_REVIEW' && cell.needs_review_count > 0
                              ? `待判 ${cell.needs_review_count}`
                              : null,
                            inferredStatus !== 'FAILED' && cell.failed_count > 0
                              ? `异常 ${cell.failed_count}`
                              : null,
                          ]
                            .filter(Boolean)
                            .join(' · ');

                          return (
                            <td className="px-1 py-2 text-center align-middle" key={cell.surface_id}>
                              {nonSampled ? (
                                <span className="inline-block rounded-[5px] bg-neutral-surface px-2 py-1.5 text-[11px] whitespace-nowrap text-text-muted">
                                  {inferredStatus === 'UNMONITORED' ? '未监测' : '未采样'}
                                </span>
                              ) : clickable ? (
                                <button
                                  className={cn(
                                    'w-full min-w-[4.5rem] rounded-[7px] px-1.5 py-1.5 text-center transition-[transform,box-shadow,background-color] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] hover:-translate-y-px hover:shadow-[var(--shadow-panel)] focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50',
                                    cellTone,
                                  )}
                                  onClick={() =>
                                    onInspectEvidence?.({
                                      title: `${row.prompt_text} · ${cell.platform_name}`,
                                      params: { run_id: runIds },
                                    })
                                  }
                                  title={`点击查看 ${row.prompt_text} 在 ${cell.platform_name} 的 ${runIds.length} 条原始证据`}
                                  type="button"
                                >
                                  <span className="block text-[11.5px] font-medium whitespace-nowrap tabular-nums">
                                    {primaryCellText}
                                  </span>
                                  <span className="mt-0.5 block text-[10px] whitespace-nowrap opacity-85 tabular-nums">
                                    {secondaryNote}
                                  </span>
                                </button>
                              ) : (
                                <div className={cn('rounded-[6px] px-1.5 py-1.5 text-[11px] whitespace-nowrap tabular-nums', cellTone)}>
                                  {primaryCellText} · 引用 {cell.citation_hit_count}
                                </div>
                              )}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <p className="text-[11px] text-text-muted">
              命中指至少一次自然提及；未监测、未采样、待判断、异常与已采未命中分别保留。
            </p>
          </div>
        )}
      </Panel>
    </div>
  );
}
