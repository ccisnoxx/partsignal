import { Link } from '@tanstack/react-router';
import { ArrowDownWideNarrowIcon, ExternalLinkIcon, SparklesIcon } from 'lucide-react';
import { useState } from 'react';

import { Badge } from '@/design-system/primitives/badge';
import { Button, buttonVariants } from '@/design-system/primitives/button';
import { EmptyState, Panel } from '@/design-system/workspace/panel';
import { cn } from '@/shared/lib/utils';
import type { LeadershipDashboard } from './leadership-dashboard.api';
import type { EvidenceSelection } from './leadership-evidence-drawer';
import { formatShortDateTime, verificationStatusLabels } from './leadership-dashboard.model';

type ArticlePerformanceRow = LeadershipDashboard['article_performance'][number];
type SortMode = 'CITED_DESC' | 'FIRST_CITED_DESC';

type Props = {
  isPrint?: boolean;
  onInspectEvidence?: (selection: EvidenceSelection) => void;
  rows: readonly ArticlePerformanceRow[];
};

export function LeadershipArticlePerformancePanel({
  isPrint = false,
  onInspectEvidence,
  rows,
}: Props) {
  const [firstCitedOnly, setFirstCitedOnly] = useState(false);
  const [sortBy, setSortBy] = useState<SortMode>('CITED_DESC');

  const firstCitedCount = rows.filter((r) => r.is_first_cited_in_period).length;
  const filteredRows = isPrint || !firstCitedOnly ? rows : rows.filter((r) => r.is_first_cited_in_period);
  const sortedRows = isPrint
    ? filteredRows
    : [...filteredRows].sort((a, b) => {
        if (sortBy === 'FIRST_CITED_DESC') {
          return (b.first_cited_at ?? '').localeCompare(a.first_cited_at ?? '');
        }
        if (b.cited_run_count !== a.cited_run_count) return b.cited_run_count - a.cited_run_count;
        return (b.first_cited_at ?? '').localeCompare(a.first_cited_at ?? '');
      });

  return (
    <Panel
      action={
        <div className="flex flex-wrap items-center gap-2">
          {!isPrint && rows.length > 0 && firstCitedCount > 0 && (
            <button
              aria-pressed={firstCitedOnly}
              className={cn(
                'inline-flex h-7 items-center gap-1 rounded-[var(--radius-control)] border px-2 text-[11px] font-medium transition-[color,background-color,border-color] duration-150 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50',
                firstCitedOnly
                  ? 'border-success-border bg-success-surface text-success'
                  : 'border-border-subtle bg-surface-raised/70 text-text-secondary hover:border-border-default hover:text-text-primary',
              )}
              onClick={() => setFirstCitedOnly((prev) => !prev)}
              type="button"
            >
              <SparklesIcon aria-hidden="true" className="size-3" />
              <span>仅看首次被引 ({firstCitedCount})</span>
            </button>
          )}
          {!isPrint && rows.length > 1 && (
            <div
              aria-label="文章排序方式"
              className="inline-flex h-7 items-center rounded-[var(--radius-control)] border border-border-subtle bg-surface-raised p-0.5"
              role="group"
            >
              {(
                [
                  { key: 'CITED_DESC', label: '按被引' },
                  { key: 'FIRST_CITED_DESC', label: '按最新' },
                ] as const
              ).map((opt) => (
                <button
                  aria-pressed={sortBy === opt.key}
                  className={cn(
                    'inline-flex items-center gap-1 rounded-[5px] px-2 py-0.5 text-[11px] font-medium transition-[color,background-color,box-shadow] duration-150',
                    sortBy === opt.key
                      ? 'bg-surface-control-active text-text-primary shadow-[var(--shadow-panel)] ring-1 ring-border-subtle/80'
                      : 'text-text-muted hover:text-text-primary',
                  )}
                  key={opt.key}
                  onClick={() => setSortBy(opt.key)}
                  type="button"
                >
                  {sortBy === opt.key && <ArrowDownWideNarrowIcon aria-hidden="true" className="size-2.5" />}
                  {opt.label}
                </button>
              ))}
            </div>
          )}
          {rows.length > 0 && <Badge variant="secondary">共 {sortedRows.length} 条归因</Badge>}
          {!isPrint && (
            <Link className={buttonVariants({ size: 'xs', variant: 'ghost' })} to="/articles">
              全部文章
            </Link>
          )}
        </div>
      }
      description="从回答中的链接追溯到具体发布记录（按发布 URL 归因）"
      flush
      title="已发布文章引用表现"
    >
      {rows.length === 0 ? (
        <EmptyState
          className="py-10"
          description="当前周期暂无已确认或精确匹配的文章引用记录。"
          title="暂无文章引用表现"
        />
      ) : sortedRows.length === 0 ? (
        <div className="flex flex-col items-center gap-2.5 px-6 py-10 text-center">
          <p className="text-xs text-text-muted">当前筛选下暂无符合条件的被引文章。</p>
          <Button onClick={() => setFirstCitedOnly(false)} size="xs" type="button" variant="outline">
            查看全部归因文章
          </Button>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-y border-border-subtle bg-surface-raised/75 text-[11px] text-text-tertiary">
                <th className="py-2.5 pr-2.5 pl-5 font-medium whitespace-nowrap">文章与发布链接</th>
                <th className="px-2 py-2.5 font-medium whitespace-nowrap">平台</th>
                <th className="px-2 py-2.5 font-medium whitespace-nowrap">核验状态</th>
                <th className="px-2 py-2.5 text-right font-medium whitespace-nowrap">被引</th>
                <th className="px-2 py-2.5 font-medium whitespace-nowrap">首次观察</th>
                {!isPrint && <th className="py-2.5 pr-5 pl-2 text-right font-medium whitespace-nowrap">证据</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-border-subtle">
              {sortedRows.map((row) => (
                <tr className="transition-colors hover:bg-surface-hover" key={row.article_publication_id}>
                  <td className="max-w-[14.5rem] py-3 pr-2.5 pl-5 xl:max-w-[16.5rem]">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="leading-snug font-medium text-text-primary">{row.article_title}</span>
                      {row.is_first_cited_in_period && (
                        <Badge dot variant="success">
                          本期首次被引
                        </Badge>
                      )}
                    </div>
                    <a
                      className="mt-1 inline-flex max-w-[13.5rem] items-center gap-1 font-mono text-[11px] text-primary hover:underline xl:max-w-[15.5rem]"
                      href={row.final_url}
                      rel="noreferrer"
                      target="_blank"
                    >
                      <span className="truncate">{row.final_url}</span>
                      <ExternalLinkIcon aria-hidden="true" className="size-3 shrink-0 opacity-70" />
                    </a>
                  </td>
                  <td className="px-2 py-3 whitespace-nowrap text-text-secondary">
                    {row.platform_name}
                  </td>
                  <td className="px-2 py-3 whitespace-nowrap">
                    <Badge
                      dot
                      variant={
                        row.verification_status === 'VERIFIED' ||
                        row.verification_status === 'AUTO_VERIFIED' ||
                        row.verification_status === 'MANUAL_VERIFIED'
                          ? 'success'
                          : row.verification_status === 'ISSUE_OPEN' ||
                              row.verification_status === 'LINK_BROKEN'
                            ? 'destructive'
                            : 'warning'
                      }
                    >
                      {verificationStatusLabels[row.verification_status] ?? row.verification_status}
                    </Badge>
                  </td>
                  <td className="px-2 py-3 text-right font-semibold whitespace-nowrap tabular-nums text-text-primary">
                    {row.cited_run_count} 次
                  </td>
                  <td className="px-2 py-3 font-mono text-[11px] whitespace-nowrap tabular-nums text-text-muted">
                    {formatShortDateTime(row.first_cited_at)}
                  </td>
                  {!isPrint && (
                    <td className="py-3 pr-5 pl-2 text-right whitespace-nowrap">
                      {onInspectEvidence && (row.sample_run_ids?.length ?? 0) > 0 && (
                        <button
                          className="rounded-[5px] px-1.5 py-1 text-xs font-medium text-primary transition-colors hover:bg-surface-selected hover:underline focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                          onClick={() =>
                            onInspectEvidence({
                              title: `文章引用：${row.article_title}`,
                              params: { article_publication_id: row.article_publication_id },
                            })
                          }
                          type="button"
                        >
                          查看回答
                        </button>
                      )}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}
