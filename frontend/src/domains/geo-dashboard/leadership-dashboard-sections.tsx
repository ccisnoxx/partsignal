import {
  ArrowDownRightIcon,
  ArrowRightIcon,
  ArrowUpRightIcon,
  BookMarkedIcon,
  ChevronDownIcon,
  HelpCircleIcon,
} from 'lucide-react';
import { useState } from 'react';

import {
  RankedComparisonList,
  RingProgress,
  Sparkline,
  TrendLineChart,
} from '@/design-system/data-viz/data-viz';
import { InlineBanner } from '@/design-system/feedback/inline-banner';
import { Badge } from '@/design-system/primitives/badge';
import { Button } from '@/design-system/primitives/button';
import { EmptyState, MetricStrip, MetricStripItem, Panel } from '@/design-system/workspace/panel';
import { cn } from '@/shared/lib/utils';
import { LeadershipArticlePerformancePanel } from './leadership-article-panel';
import type { LeadershipDashboard, LeadershipRateMetric } from './leadership-dashboard.api';
import {
  collectionModeLabels,
  formatCi,
  formatDeltaPp,
  formatDiffCi,
  formatRate,
  formatShortDateTime,
} from './leadership-dashboard.model';
import type { EvidenceSelection } from './leadership-evidence-drawer';
import {
  LeadershipQuestionMatrixPanel,
  type MatrixFilterMode,
} from './leadership-matrix-panel';

type Props = {
  activeSurfaceId?: string;
  data: LeadershipDashboard;
  onGranularityChange?: (granularity: 'DAY' | 'WEEK') => void;
  onInspectEvidence?: (selection: EvidenceSelection) => void;
  onSelectSurface?: (surfaceId: string | undefined) => void;
  isPrint?: boolean;
};

function RateSubline({ metric }: { metric: LeadershipRateMetric }) {
  const ci = formatCi(metric.ci_95);
  const diffCi = formatDiffCi(metric.delta_ci_95);
  const hasDelta = metric.delta_pp !== null && metric.delta_pp !== undefined;
  const isUp = hasDelta && (metric.delta_pp ?? 0) > 0;
  const isDown = hasDelta && (metric.delta_pp ?? 0) < 0;
  const deltaClass = !hasDelta
    ? 'text-text-muted'
    : isUp
      ? 'inline-flex items-center gap-0.5 rounded-[5px] border border-success-border/70 bg-success-surface px-1.5 py-0.5 font-semibold text-success'
      : isDown
        ? 'inline-flex items-center gap-0.5 rounded-[5px] border border-danger-border/70 bg-danger-surface px-1.5 py-0.5 font-semibold text-danger'
        : 'text-text-secondary';

  return (
    <div className="space-y-1.5 text-xs">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className={deltaClass} title={diffCi ?? undefined}>
          {isUp && <ArrowUpRightIcon aria-hidden="true" className="size-3" />}
          {isDown && <ArrowDownRightIcon aria-hidden="true" className="size-3" />}
          <span>{formatDeltaPp(metric.delta_pp)}</span>
        </span>
        <span className="tabular-nums text-text-muted">
          样本：{metric.numerator} / {metric.denominator}
          {metric.previous_denominator > 0
            ? ` · 上期 ${metric.previous_numerator}/${metric.previous_denominator}`
            : ''}
        </span>
      </div>
      {(ci || diffCi) && (
        <div className="space-y-0.5 text-[11px] tabular-nums text-text-tertiary">
          {ci && <p className="whitespace-nowrap">{ci}</p>}
          {diffCi && (
            <p className="flex flex-wrap items-center gap-1.5">
              <span className="whitespace-nowrap">{diffCi.split(' · ')[0]}</span>
              {metric.delta_ci_95?.excludes_zero && (
                <span className="rounded bg-success-surface px-1 py-0.5 text-[10px] font-medium text-success">
                  统计显著
                </span>
              )}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

function SpecializedStatStrip({
  items,
}: {
  items: ReadonlyArray<{ label: string; value: number; tone?: 'primary' | 'success' | 'warning' }>;
}) {
  return (
    <dl className="grid grid-cols-2 gap-3 sm:grid-cols-5">
      {items.map((item) => (
        <div
          className="rounded-[var(--radius-control)] border border-border-subtle/80 bg-surface-raised/55 px-3 py-2"
          key={item.label}
        >
          <dt className="text-[11px] text-text-tertiary">{item.label}</dt>
          <dd
            className={cn(
              'mt-1 text-base font-semibold tabular-nums',
              item.tone === 'primary'
                ? 'text-primary'
                : item.tone === 'success'
                  ? 'text-success'
                  : item.tone === 'warning' && item.value > 0
                    ? 'text-warning'
                    : 'text-text-primary',
            )}
          >
            {item.value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

export function LeadershipDashboardView({
  activeSurfaceId,
  data,
  onGranularityChange,
  onInspectEvidence,
  onSelectSurface,
  isPrint = false,
}: Props) {
  const [matrixFilter, setMatrixFilter] = useState<MatrixFilterMode>('ALL');
  const [trendHoveredIndex, setTrendHoveredIndex] = useState<number | null>(null);
  const [trendPinnedIndex, setTrendPinnedIndex] = useState<number | null>(null);

  const { summary_cards: cards, data_quality: quality } = data;
  const surfaceColumns = data.platform_comparisons;
  const trendPoints = data.trend_series.map((bucket) => ({
    key: bucket.bucket_key,
    label: bucket.label,
    primaryRate: bucket.natural_mention_rate ?? null,
    primaryDetail: `${bucket.mention_numerator}/${bucket.mention_denominator}`,
    secondaryRate: bucket.citation_hit_rate ?? null,
    secondaryDetail: `${bucket.citation_numerator}/${bucket.citation_denominator}`,
  }));

  const safePinnedIndex =
    trendPinnedIndex !== null && trendPinnedIndex < data.trend_series.length
      ? trendPinnedIndex
      : null;
  const activeTrendIndex = trendHoveredIndex ?? safePinnedIndex;

  const mentionSparkline = data.trend_series.map((bucket) => bucket.natural_mention_rate ?? null);
  const citationSparkline = data.trend_series.map((bucket) => bucket.citation_hit_rate ?? null);
  const surfaceByItemId = new Map<string, string>();
  const platformItems = surfaceColumns.map((row) => {
    const id = `${row.surface_id}-${row.collection_mode}`;
    surfaceByItemId.set(id, row.surface_id);
    return {
      id,
      active: Boolean(activeSurfaceId && row.surface_id === activeSurfaceId),
      name: row.platform_name,
      modeLabel: collectionModeLabels[row.collection_mode] ?? row.collection_mode,
      sampleLabel: `${row.mention_denominator} 条有效回答`,
      primaryRate: row.natural_mention_rate ?? null,
      primaryValueText: `${formatRate(row.natural_mention_rate)} (${row.mention_numerator}/${row.mention_denominator})`,
      secondaryRate: row.citation_hit_rate ?? null,
      secondaryValueText: `${formatRate(row.citation_hit_rate)} (${row.citation_numerator}/${row.citation_denominator})`,
      warnings: [
        ...(row.needs_review_count > 0
          ? [{ label: `待判断 ${row.needs_review_count}`, tone: 'warning' as const }]
          : []),
        ...(row.failed_count > 0
          ? [{ label: `采集异常 ${row.failed_count}`, tone: 'destructive' as const }]
          : []),
      ],
    };
  });

  const qualityTotal = Math.max(
    quality.planned_total,
    quality.completed_valid_count + quality.needs_review_count + quality.failed_count + quality.pending_count,
  );
  const qualityPct = (count: number) => (qualityTotal > 0 ? Math.min(100, (count / qualityTotal) * 100) : 0);
  const completionRateLabel =
    quality.planned_total > 0
      ? `${((quality.completed_valid_count / quality.planned_total) * 100).toFixed(1)}%`
      : '—';

  function jumpToPendingMatrix() {
    setMatrixFilter('ATTENTION');
    const el = document.getElementById('geo-question-matrix');
    if (el && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }

  return (
    <div className="space-y-5">
      {data.comparability_warnings.length > 0 && (
        <InlineBanner title="统计口径与样本完整性提示" tone="warning">
          <ul className="list-disc space-y-0.5 pl-4 text-xs">
            {data.comparability_warnings.map((warning) => (
              <li key={warning}>{warning}</li>
            ))}
          </ul>
        </InlineBanner>
      )}

      {quality.needs_review_count > 0 && (
        <InlineBanner
          actions={
            !isPrint && data.question_platform_matrix.length > 0 ? (
              <Button onClick={jumpToPendingMatrix} size="xs" type="button" variant="outline">
                <span>定位待判断问题</span>
                <ArrowRightIcon aria-hidden="true" className="size-3" />
              </Button>
            ) : undefined
          }
          tone="info"
        >
          当前窗口仍有 <strong>待判断 {quality.needs_review_count} 条</strong>（含待确认候选引用{' '}
          {quality.pending_candidate_links_count} 条），未纳入有效命中分母；完成确认后看板将实时刷新。
        </InlineBanner>
      )}

      {/* 4 个核心效果指标（Prism Glass 重点指标带，打印视图保持纯色高对比） */}
      <section aria-label="核心效果指标" className="space-y-2.5">
        <MetricStrip columns={4} variant={isPrint ? 'solid' : 'glass'}>
          <MetricStripItem
            accent="primary"
            footer={
              cards.perspective === 'COMPANY' ? (
                <div className="space-y-0.5 tabular-nums">
                  <p>
                    品牌分项：{formatRate(cards.brand_mention_breakdown.rate)}（
                    {cards.brand_mention_breakdown.numerator}/{cards.brand_mention_breakdown.denominator}）
                  </p>
                  <p>
                    产品分项：{formatRate(cards.product_mention_breakdown.rate)}（
                    {cards.product_mention_breakdown.numerator}/{cards.product_mention_breakdown.denominator}）
                  </p>
                </div>
              ) : (
                <p className="tabular-nums">
                  公司品牌侧注：{formatRate(cards.brand_mention_breakdown.rate)}（
                  {cards.brand_mention_breakdown.numerator}/{cards.brand_mention_breakdown.denominator}）
                </p>
              )
            }
            label="自然提及率"
            meta={
              cards.perspective === 'SINGLE_PRODUCT'
                ? `单产品：${cards.selected_product_label ?? '指定产品'}`
                : '公司总览'
            }
            subline={<RateSubline metric={cards.natural_mention_rate} />}
            value={formatRate(cards.natural_mention_rate.rate)}
            visual={<Sparkline tone="primary" values={mentionSparkline} />}
          />

          <MetricStripItem
            accent="success"
            footer={`未完整检查引用：${cards.citation_unobserved_count} 条（单独列示，不计为未命中）`}
            label="文章引用命中率"
            meta="回答级去重"
            subline={<RateSubline metric={cards.article_citation_hit_rate} />}
            value={formatRate(cards.article_citation_hit_rate.rate)}
            visual={<Sparkline tone="success" values={citationSparkline} />}
          />

          <MetricStripItem
            footer="未采样问题不解释为无效果"
            label="核心问题命中覆盖"
            meta="固定核心问题"
            subline={
              <div className="space-y-0.5 text-xs tabular-nums text-text-secondary">
                <p>覆盖率：{formatRate(cards.core_question_coverage.coverage_rate)}</p>
                <p className="text-text-muted">
                  已采样 {cards.core_question_coverage.sampled_questions} 题 · 未采样缺口{' '}
                  {cards.core_question_coverage.unsampled_questions} 题
                </p>
              </div>
            }
            value={
              <>
                {cards.core_question_coverage.hit_questions}
                <span className="ml-1 text-base font-normal text-text-secondary">
                  / {cards.core_question_coverage.total_core_questions}
                </span>
              </>
            }
            visual={
              <RingProgress
                ariaLabel="核心问题命中覆盖率"
                centerLabel={
                  cards.core_question_coverage.coverage_rate !== null &&
                  cards.core_question_coverage.coverage_rate !== undefined
                    ? `${Math.round(cards.core_question_coverage.coverage_rate * 100)}%`
                    : '—'
                }
                size={46}
                strokeWidth={4.5}
                tone="primary"
                value={cards.core_question_coverage.coverage_rate}
              />
            }
          />

          <MetricStripItem
            footer={cards.first_cited_articles.note}
            label="首次被引文章数"
            meta="去重发布 URL"
            subline={
              <span className="tabular-nums text-text-secondary">
                本期累计被引发布数：{cards.first_cited_articles.total_cited_publications_in_period}
              </span>
            }
            value={
              <>
                {cards.first_cited_articles.first_cited_count}
                <span className="ml-1 text-base font-normal text-text-secondary">篇</span>
              </>
            }
            visual={
              cards.first_cited_articles.total_cited_publications_in_period > 0 ? (
                <RingProgress
                  ariaLabel="首次被引占本期累计被引比例"
                  centerLabel={`${Math.round(
                    (cards.first_cited_articles.first_cited_count /
                      cards.first_cited_articles.total_cited_publications_in_period) *
                      100,
                  )}%`}
                  size={46}
                  strokeWidth={4.5}
                  tone="success"
                  value={
                    cards.first_cited_articles.first_cited_count /
                    cards.first_cited_articles.total_cited_publications_in_period
                  }
                />
              ) : (
                <span
                  aria-hidden="true"
                  className="inline-flex size-11 items-center justify-center rounded-full border border-border-subtle bg-surface-raised/70 text-text-tertiary"
                >
                  <BookMarkedIcon className="size-4.5" />
                </span>
              )
            }
          />
        </MetricStrip>

        <p className="flex flex-wrap items-center gap-1.5 px-0.5 text-xs text-text-muted">
          <HelpCircleIcon aria-hidden="true" className="size-3.5 shrink-0 text-text-tertiary" />
          <span>
            固定核心自然问题 · {quality.completed_valid_count} 条有效回答 ·{' '}
            {cards.citation_unobserved_count} 条引用信息不完整，未计入引用率分母
          </span>
        </p>
      </section>

      {/* 趋势变化 + 分平台对比（62/38 双栏） */}
      <div className={cn('grid gap-5', !isPrint && 'xl:grid-cols-[minmax(0,1.65fr)_minmax(20rem,1fr)]')}>
        <Panel
          action={
            !isPrint && onGranularityChange ? (
              <div className="inline-flex items-center rounded-[var(--radius-control)] border border-border-subtle bg-surface-raised p-0.5">
                {(['DAY', 'WEEK'] as const).map((mode) => (
                  <button
                    className={cn(
                      'rounded-[6px] px-2.5 py-1 text-xs font-medium transition-[color,background-color,box-shadow] duration-150',
                      data.bucket_granularity === mode
                        ? 'bg-surface-control-active text-text-primary shadow-[var(--shadow-panel)] ring-1 ring-border-subtle/80'
                        : 'text-text-muted hover:text-text-primary',
                    )}
                    key={mode}
                    onClick={() => onGranularityChange(mode)}
                    type="button"
                  >
                    {mode === 'DAY' ? '按日' : '按周'}
                  </button>
                ))}
              </div>
            ) : undefined
          }
          description={`按${data.bucket_granularity === 'WEEK' ? '周' : '日'}统计，保留每期有效样本分母；无采样桶断线，不补零。`}
          title="可见性趋势"
        >
          {data.trend_series.length === 0 ? (
            <EmptyState
              className="py-10"
              description="当前筛选周期内尚未沉淀有效自然提及或引用样本。"
              nextStep="可放宽统计周期、切换全部平台，或前往「今日监测」完成最新采样。"
              title="暂无趋势数据"
            />
          ) : (
            <div className="space-y-4">
              <TrendLineChart
                ariaLabel="自然提及率与文章引用命中率趋势图"
                hoveredIndex={trendHoveredIndex}
                onHoveredIndexChange={setTrendHoveredIndex}
                onPinnedIndexChange={setTrendPinnedIndex}
                pinnedIndex={safePinnedIndex}
                points={trendPoints}
                primaryLabel="自然提及率"
                secondaryLabel="文章引用命中率"
                xAxisCaption={data.bucket_granularity === 'WEEK' ? '周时间桶' : '日时间桶'}
              />
              <details
                className="group border-t border-border-subtle pt-3"
                open={isPrint || data.trend_series.length <= 7}
              >
                <summary className="flex cursor-pointer list-none items-center justify-between gap-2 text-xs font-medium text-text-secondary transition-colors hover:text-text-primary">
                  <span>
                    时间桶采样明细（共 {data.trend_series.length} 期
                    {!isPrint && ' · 悬停或点击行与曲线联动'}）
                  </span>
                  <ChevronDownIcon
                    aria-hidden="true"
                    className="size-3.5 text-text-tertiary transition-transform duration-150 group-open:rotate-180"
                  />
                </summary>
                <div className="mt-2.5 overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-border-subtle text-text-tertiary">
                        <th className="py-2 pr-3 pl-2 font-medium whitespace-nowrap">时间桶</th>
                        <th className="py-2 pr-3 font-medium whitespace-nowrap">自然提及率</th>
                        <th className="py-2 pr-3 font-medium whitespace-nowrap">提及率图示</th>
                        <th className="py-2 pr-2 font-medium whitespace-nowrap">文章引用命中率</th>
                      </tr>
                    </thead>
                    <tbody
                      className="divide-y divide-border-subtle/80"
                      onMouseLeave={() => setTrendHoveredIndex(null)}
                    >
                      {data.trend_series.map((bucket, idx) => {
                        const highlighted = activeTrendIndex === idx;
                        const pinned = safePinnedIndex === idx;
                        return (
                          <tr
                            className={cn(
                              'transition-colors',
                              !isPrint && 'cursor-pointer',
                              highlighted
                                ? 'bg-surface-selected/70'
                                : 'hover:bg-surface-hover/60',
                            )}
                            key={bucket.bucket_key}
                            onClick={
                              !isPrint
                                ? () => setTrendPinnedIndex((prev) => (prev === idx ? null : idx))
                                : undefined
                            }
                            onMouseEnter={!isPrint ? () => setTrendHoveredIndex(idx) : undefined}
                          >
                            <td className="py-2 pr-3 pl-2 font-mono font-medium whitespace-nowrap text-text-primary">
                              <span className="inline-flex items-center gap-1.5">
                                <span
                                  aria-hidden="true"
                                  className={cn(
                                    'size-1.5 rounded-full transition-colors',
                                    pinned
                                      ? 'bg-primary'
                                      : highlighted
                                        ? 'bg-primary/55'
                                        : 'bg-transparent',
                                  )}
                                />
                                <span>{bucket.label}</span>
                              </span>
                            </td>
                            <td className="py-2 pr-3 tabular-nums text-text-primary">
                              {formatRate(bucket.natural_mention_rate)}
                              <span className="ml-1 text-text-tertiary">
                                ({bucket.mention_numerator}/{bucket.mention_denominator})
                              </span>
                            </td>
                            <td className="py-2 pr-3">
                              {bucket.natural_mention_rate === null || bucket.natural_mention_rate === undefined ? (
                                <span className="text-text-tertiary">— 断线（暂无样本）</span>
                              ) : (
                                <div className="h-1.5 w-28 overflow-hidden rounded-full bg-chart-track">
                                  <div
                                    className="h-full rounded-full bg-[var(--chart-1)]"
                                    style={{ width: `${Math.round(bucket.natural_mention_rate * 100)}%` }}
                                  />
                                </div>
                              )}
                            </td>
                            <td className="py-2 pr-2 tabular-nums text-text-primary">
                              {formatRate(bucket.citation_hit_rate)}
                              <span className="ml-1 text-text-tertiary">
                                ({bucket.citation_numerator}/{bucket.citation_denominator})
                              </span>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </details>
            </div>
          )}
        </Panel>

        <Panel description="按平台与采集方式独立统计，不跨方式直接平均。" title="分平台表现">
          {platformItems.length === 0 ? (
            <EmptyState
              className="py-10"
              description="当前筛选周期内尚未采集到各平台有效样本。"
              nextStep="可调整日期范围或前往「采集运行」查看采样批次进度。"
              title="暂无分平台样本"
            />
          ) : (
            <div className="space-y-5">
              <RankedComparisonList
                items={platformItems}
                onSelectItem={
                  !isPrint && onSelectSurface
                    ? (item) => {
                        const targetSurfaceId = surfaceByItemId.get(item.id);
                        if (!targetSurfaceId) return;
                        onSelectSurface(activeSurfaceId === targetSurfaceId ? undefined : targetSurfaceId);
                      }
                    : undefined
                }
              />
              <div className="rounded-r-[var(--radius-control)] border-l-2 border-info-border bg-surface-raised/65 px-3.5 py-2.5 text-xs leading-relaxed text-text-secondary">
                不同平台与采集方式（人工/API/浏览器）均独立分项统计，便于安排下一轮内容与采样工作。
              </div>
            </div>
          )}
        </Panel>
      </div>

      {/* 被引用文章表现 + 核心问题覆盖矩阵（62/38 与上方趋势栏对齐） */}
      <div className={cn('grid gap-5', !isPrint && 'xl:grid-cols-[minmax(0,1.65fr)_minmax(20rem,1fr)]')}>
        <LeadershipArticlePerformancePanel
          isPrint={isPrint}
          onInspectEvidence={onInspectEvidence}
          rows={data.article_performance}
        />

        <LeadershipQuestionMatrixPanel
          activeSurfaceId={activeSurfaceId}
          filterMode={matrixFilter}
          id="geo-question-matrix"
          isPrint={isPrint}
          onFilterModeChange={setMatrixFilter}
          onInspectEvidence={onInspectEvidence}
          rows={data.question_platform_matrix}
        />
      </div>

      {/* 次级指标、采样数据质量、以及独立专项问题区 */}
      <div className="grid gap-4 lg:grid-cols-3">
        <Panel title="次级指标：明确推荐率">
          <div className="flex items-center justify-between gap-4">
            <div className="min-w-0">
              <div className="flex items-baseline gap-2">
                <span className="type-kpi text-[26px] text-text-primary">
                  {formatRate(cards.recommendation_rate.rate)}
                </span>
                <span className="text-xs tabular-nums text-text-muted">
                  （{cards.recommendation_rate.numerator}/{cards.recommendation_rate.denominator}）
                </span>
              </div>
              <p className="mt-2 text-xs text-text-tertiary">
                无法判断/未填：{cards.recommendation_unknown_count} 条（不计入否定推荐）
              </p>
            </div>
            <RingProgress
              ariaLabel="明确推荐率"
              centerLabel={
                cards.recommendation_rate.rate !== null &&
                cards.recommendation_rate.rate !== undefined
                  ? `${Math.round(cards.recommendation_rate.rate * 100)}%`
                  : '—'
              }
              size={50}
              strokeWidth={5}
              tone="success"
              value={cards.recommendation_rate.rate}
            />
          </div>
        </Panel>

        <Panel
          action={
            <span className="font-mono text-[11px] tabular-nums text-text-tertiary">
              {formatShortDateTime(data.period_from)} — {formatShortDateTime(data.period_to)}
            </span>
          }
          className="lg:col-span-2"
          description="工作量辅助指标，与上方 GEO 效果分拆，不合成综合分"
          title="采样完成与数据质量"
        >
          <div className="space-y-3">
            {qualityTotal > 0 && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2 text-[11.5px] tabular-nums">
                  <span className="font-medium text-text-secondary">
                    计划有效完成率 <strong className="text-text-primary">{completionRateLabel}</strong>
                  </span>
                  <span className="text-text-tertiary">
                    {quality.completed_valid_count} / {quality.planned_total} 条计划样本
                  </span>
                </div>
                <div
                  aria-hidden="true"
                  className="flex h-2 w-full overflow-hidden rounded-full bg-chart-track"
                >
                  {quality.completed_valid_count > 0 && (
                    <div
                      className="h-full bg-[var(--chart-2)] transition-[width] duration-200"
                      style={{ width: `${qualityPct(quality.completed_valid_count)}%` }}
                      title={`有效完成：${quality.completed_valid_count} 条`}
                    />
                  )}
                  {quality.needs_review_count > 0 && (
                    <div
                      className="h-full bg-warning transition-[width] duration-200"
                      style={{ width: `${qualityPct(quality.needs_review_count)}%` }}
                      title={`待判断：${quality.needs_review_count} 条`}
                    />
                  )}
                  {quality.failed_count > 0 && (
                    <div
                      className="h-full bg-danger transition-[width] duration-200"
                      style={{ width: `${qualityPct(quality.failed_count)}%` }}
                      title={`采集异常：${quality.failed_count} 条`}
                    />
                  )}
                </div>
              </div>
            )}
            <div className="flex flex-wrap gap-2">
              <Badge dot variant="success">
                有效完成 {quality.completed_valid_count} / 计划 {quality.planned_total}
              </Badge>
              <Badge dot variant={quality.needs_review_count > 0 ? 'warning' : 'outline'}>
                待判断 {quality.needs_review_count}
              </Badge>
              <Badge variant="outline">待采集 {quality.pending_count}</Badge>
              <Badge dot variant={quality.failed_count > 0 ? 'destructive' : 'outline'}>
                采集异常 {quality.failed_count}
              </Badge>
              <Badge variant="outline">已改问排除 {quality.query_modified_excluded_count}</Badge>
              <Badge variant="outline">探索性排除 {quality.exploratory_excluded_count}</Badge>
              <Badge dot variant="info">历史补录 {quality.backfill_count}</Badge>
            </div>
          </div>
        </Panel>
      </div>

      <section className="grid gap-4 md:grid-cols-2">
        <Panel
          action={<span className="text-[11px] text-text-tertiary">独立展示，不计入自然提及率</span>}
          title="品牌 / 型号定向问题"
        >
          <SpecializedStatStrip
            items={[
              { label: '总采样', value: data.brand_model_section.total_runs },
              { label: '有效完成', value: data.brand_model_section.valid_completed_runs },
              { label: '提及命中', value: data.brand_model_section.mention_hit_runs, tone: 'primary' },
              { label: '引用命中', value: data.brand_model_section.citation_hit_runs, tone: 'success' },
              { label: '待判断', value: data.brand_model_section.needs_review_runs, tone: 'warning' },
            ]}
          />
        </Panel>

        <Panel
          action={<span className="text-[11px] text-text-tertiary">独立展示，不计入自然提及率</span>}
          title="文章定位核查"
        >
          <SpecializedStatStrip
            items={[
              { label: '总采样', value: data.article_lookup_section.total_runs },
              { label: '有效完成', value: data.article_lookup_section.valid_completed_runs },
              { label: '引用定位命中', value: data.article_lookup_section.citation_hit_runs, tone: 'success' },
              { label: '待判断', value: data.article_lookup_section.needs_review_runs, tone: 'warning' },
              { label: '采集异常', value: data.article_lookup_section.failed_runs, tone: 'warning' },
            ]}
          />
        </Panel>
      </section>
    </div>
  );
}
