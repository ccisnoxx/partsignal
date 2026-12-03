import { useQuery } from '@tanstack/react-query';
import { InlineBanner } from '@/design-system/feedback/inline-banner';
import { Button } from '@/design-system/primitives/button';
import { MetadataDisclosure, MetadataList } from '@/design-system/primitives/metadata-disclosure';
import { Skeleton } from '@/design-system/primitives/skeleton';
import { TableShell } from '@/design-system/data-table/table-shell';
import { OpportunitySummary } from '@/shared/geo/opportunity-summary';
import { formatTechnicalStatus, resolveGeoRunStatusLabel } from '@/shared/ui-copy';
import { overviewOptions } from './insights.api';
import { canShowSnapshot, CellIdentity, ExclusionTable, InsightSection, MetricCards, MetricReadout, ReadFailure } from './insights-components';
import { InsightPageFrame, useInsightNavigation, type InsightPageProps } from './insight-page-frame';
import { formatTime, type OnDrilldown, type Overview } from './insights.model';

export function OverviewPage(props: InsightPageProps) {
  const query = useQuery(overviewOptions(props.search));
  const { onDrilldown, focusReturn } = useInsightNavigation(props.onSearchChange);
  return <InsightPageFrame {...props} activeTab="overview" focusReturn={focusReturn} title="分析中心" refresh={() => void query.refetch()}>
    {query.isFetching && (
      <div className="space-y-3">
        <p className="text-xs text-text-secondary" role="status">{query.data ? '正在刷新监测总览…' : '正在读取监测总览…'}</p>
        {!query.data && <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3"><Skeleton className="h-36 rounded-[var(--radius-panel)]" /><Skeleton className="h-36 rounded-[var(--radius-panel)]" /><Skeleton className="h-36 rounded-[var(--radius-panel)]" /></div>}
      </div>
    )}
    {query.error && <ReadFailure error={query.error} retained={!!query.data} retry={() => void query.refetch()} />}
    {canShowSnapshot(query.error) && query.data && <OverviewContent overview={query.data} onDrilldown={onDrilldown} />}
  </InsightPageFrame>;
}

function OverviewContent({ overview, onDrilldown }: { overview: Overview; onDrilldown: OnDrilldown }) {
  return <div className="min-w-0 space-y-5"><p className="text-xs text-text-tertiary">快照时间：{formatTime(overview.as_of)} · 全部区块共享同一筛选</p>
    {overview.data_quality.candidate_run_count === 0 && <InlineBanner tone="info">当前筛选没有运行样本。可调整日期、对象或采集条件；指标空值表示不可计算。</InlineBanner>}
    <InsightSection id="overview-cards" title="运行与数据指标"><MetricCards metrics={overview.cards} onDrilldown={onDrilldown} /></InsightSection>
    <InsightSection id="overview-performance" title="监测对象表现">{!overview.metric_cells.length && <p className="text-sm text-text-secondary">当前筛选没有对象指标。</p>}{overview.metric_cells.map((cell) => <div className="space-y-3 border-t border-border-subtle pt-4 first:border-t-0 first:pt-0" key={cell.cell_key}><CellIdentity cell={cell} /><MetricCards metrics={cell.cards} onDrilldown={onDrilldown} /></div>)}</InsightSection>
    <InsightSection id="overview-products" title="关键产品"><p className="text-sm text-text-secondary">产品按独立维度单元展示，不跨观测面、采集模式或版本合并。</p>{!overview.key_products.length && <p className="text-sm text-text-secondary">当前筛选没有关键产品。</p>}{overview.key_products.map((cell) => <div className="space-y-3 border-t border-border-subtle pt-4 first:border-t-0 first:pt-0" key={cell.cell_key}><CellIdentity cell={cell} /><MetricCards metrics={cell.cards} onDrilldown={onDrilldown} /></div>)}</InsightSection>
    <InsightSection id="overview-risks" title="事实风险摘要">
      {!overview.risks.length && <p className="text-sm text-text-secondary">当前筛选没有风险维度单元。</p>}
      <div className="grid gap-3 sm:grid-cols-2">
        {overview.risks.map((risk) => {
          const matched = overview.metric_cells.find((cell) => cell.cell_key === risk.cell_key);
          return (
            <div className="space-y-2.5 rounded-[var(--radius-panel)] border border-border-subtle bg-surface-raised/35 p-4" key={risk.cell_key}>
              <p className="text-sm font-semibold text-text-primary">
                {matched?.display_name ?? '监测对象维度单元'}
              </p>
              <MetricReadout compact metric={risk.severe_error} onDrilldown={onDrilldown} />
              <MetadataDisclosure summary="技术详情">
                <MetadataList
                  items={[
                    { label: '对象 ID', value: risk.subject_id, mono: true, copyable: true },
                    { label: '维度单元键', value: risk.cell_key, mono: true, copyable: true },
                  ]}
                />
              </MetadataDisclosure>
            </div>
          );
        })}
      </div>
    </InsightSection>
    <InsightSection id="overview-batches" title="近期批次">
      {!overview.recent_batches.length ? (
        <p className="text-sm text-text-secondary">当前筛选没有批次。</p>
      ) : (
        <TableShell regionLabel="近期批次表">
          <thead>
            <tr>
              <th scope="col">创建时间与批次</th>
              <th data-column-role="numeric" scope="col">当前筛选运行数</th>
              <th scope="col">运行状态分布</th>
              <th data-column-role="actions" scope="col">样本</th>
            </tr>
          </thead>
          <tbody>
            {overview.recent_batches.map((batch) => {
              const statusEntries = Object.entries(batch.status_counts);
              return (
                <tr key={batch.batch_id}>
                  <th scope="row" className="min-w-0 space-y-1.5 font-normal">
                    <p className="font-medium text-text-primary">{formatTime(batch.created_at)}</p>
                    <MetadataDisclosure summary="技术详情" summaryMeta={`批次 ${batch.batch_id.slice(0, 8)}`}>
                      <MetadataList
                        items={[
                          { label: '批次 ID', value: batch.batch_id, mono: true, copyable: true },
                          {
                            label: '原始状态明细',
                            value: statusEntries
                              .map(([status, count]) => `${formatTechnicalStatus(resolveGeoRunStatusLabel(status), status)}：${count}`)
                              .join('；'),
                          },
                        ]}
                      />
                    </MetadataDisclosure>
                  </th>
                  <td data-column-role="numeric">{batch.candidate_run_count}</td>
                  <td>
                    <div className="space-y-0.5 text-xs">
                      {statusEntries.map(([status, count]) => (
                        <p key={status}>{resolveGeoRunStatusLabel(status)}：{count}</p>
                      ))}
                    </div>
                  </td>
                  <td data-column-role="actions">
                    <Button variant="outline" size="sm" onClick={() => onDrilldown(batch.drilldown)}>查看批次样本</Button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </TableShell>
      )}
    </InsightSection>
    <InsightSection id="overview-quality" title="数据质量摘要"><p className="text-sm text-text-secondary">候选运行 {overview.data_quality.candidate_run_count} · 合格 {overview.data_quality.eligible_run_count} · 排除 {overview.data_quality.excluded_run_count} · 完整维度单元 {overview.data_quality.dimension_count}</p><ExclusionTable reasons={overview.data_quality.exclusion_reason_counts}/><MetricCards metrics={overview.data_quality.cards} onDrilldown={onDrilldown}/></InsightSection>
    <InsightSection id="overview-opportunities" title="机会状态"><OpportunitySummary summary={overview.open_opportunities} /></InsightSection>
    <p className="text-xs text-text-tertiary">趋势、SOV、引用与声明明细请进入「回答洞察」；机会处理沿用「优化机会」。</p>
  </div>;
}
