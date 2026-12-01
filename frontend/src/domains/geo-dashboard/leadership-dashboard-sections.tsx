import { Link } from '@tanstack/react-router';
import { HelpCircleIcon } from 'lucide-react';

import { TrendLineChart } from '@/design-system/data-viz/data-viz';
import { InlineBanner } from '@/design-system/feedback/inline-banner';
import { Badge } from '@/design-system/primitives/badge';
import { buttonVariants } from '@/design-system/primitives/button';
import { MetricStrip, MetricStripItem, Panel } from '@/design-system/workspace/panel';
import { cn } from '@/shared/lib/utils';
import type { LeadershipDashboard, LeadershipRateMetric } from './leadership-dashboard.api';
import type { EvidenceSelection } from './leadership-evidence-drawer';
import {
  collectionModeLabels,
  formatCi,
  formatDeltaPp,
  formatRate,
  formatShortDateTime,
  verificationStatusLabels,
} from './leadership-dashboard.model';

type Props = {
  data: LeadershipDashboard;
  onGranularityChange?: (granularity: 'DAY' | 'WEEK') => void;
  onInspectEvidence?: (selection: EvidenceSelection) => void;
  isPrint?: boolean;
};

function RateSubline({ metric }: { metric: LeadershipRateMetric }) {
  const ci = formatCi(metric.ci_95);
  const deltaClass =
    metric.delta_pp === null || metric.delta_pp === undefined
      ? 'text-text-muted'
      : metric.delta_pp > 0
        ? 'rounded-[4px] bg-success-surface px-1.5 py-0.5 font-semibold text-success'
        : metric.delta_pp < 0
          ? 'rounded-[4px] bg-danger-surface px-1.5 py-0.5 font-semibold text-danger'
          : 'text-text-secondary';

  return (
    <div className="space-y-1 text-xs">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className={deltaClass}>{formatDeltaPp(metric.delta_pp)}</span>
        <span className="tabular-nums text-text-muted">
          样本：{metric.numerator} / {metric.denominator}
          {metric.previous_denominator > 0
            ? ` · 上期 ${metric.previous_numerator}/${metric.previous_denominator}`
            : ''}
        </span>
      </div>
      {ci && <p className="text-[11px] tabular-nums text-text-tertiary">{ci}</p>}
    </div>
  );
}

export function LeadershipDashboardView({
  data,
  onGranularityChange,
  onInspectEvidence,
  isPrint = false,
}: Props) {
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
        <InlineBanner tone="info">
          当前窗口仍有 <strong>待判断 {quality.needs_review_count} 条</strong>（含待确认候选引用{' '}
          {quality.pending_candidate_links_count} 条），未纳入有效命中分母；完成确认后看板将实时刷新。
        </InlineBanner>
      )}

      {/* 4 个核心效果指标（瑞士一体分隔指标带） */}
      <section aria-label="核心效果指标" className="space-y-2.5">
        <MetricStrip columns={4}>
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
          />

          <MetricStripItem
            accent="success"
            footer={`未完整检查引用：${cards.citation_unobserved_count} 条（单独列示，不计为未命中）`}
            label="文章引用命中率"
            meta="回答级去重"
            subline={<RateSubline metric={cards.article_citation_hit_rate} />}
            value={formatRate(cards.article_citation_hit_rate.rate)}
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
          />
        </MetricStrip>

        <p className="flex flex-wrap items-center gap-1.5 text-xs text-text-muted">
          <HelpCircleIcon aria-hidden="true" className="size-3.5 shrink-0 text-text-tertiary" />
          <span>
            固定核心自然问题 · {quality.completed_valid_count} 条有效回答 ·{' '}
            {cards.citation_unobserved_count} 条引用信息不完整，未计入引用率分母
          </span>
        </p>
      </section>

      {/* 趋势变化 + 分平台对比（64/36 双栏） */}
      <div className={cn('grid gap-5', !isPrint && 'xl:grid-cols-[minmax(0,1.72fr)_minmax(20rem,1fr)]')}>
        <Panel
          action={
            !isPrint && onGranularityChange ? (
              <div className="inline-flex items-center rounded-[var(--radius-control)] border border-border-subtle bg-surface-raised p-0.5">
                {(['DAY', 'WEEK'] as const).map((mode) => (
                  <button
                    className={cn(
                      'rounded-[5px] px-2.5 py-1 text-xs font-medium transition-colors',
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
            <p className="py-6 text-center text-sm text-text-muted">当前周期暂无趋势数据。</p>
          ) : (
            <div className="space-y-4">
              <TrendLineChart
                ariaLabel="自然提及率与文章引用命中率趋势图"
                points={trendPoints}
                primaryLabel="自然提及率"
                secondaryLabel="文章引用命中率"
                xAxisCaption={data.bucket_granularity === 'WEEK' ? '周时间桶' : '日时间桶'}
              />
              <div className="overflow-x-auto border-t border-border-subtle pt-3">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-border-subtle text-text-tertiary">
                      <th className="py-2 pr-3 font-medium whitespace-nowrap">时间桶</th>
                      <th className="py-2 pr-3 font-medium whitespace-nowrap">自然提及率</th>
                      <th className="py-2 pr-3 font-medium whitespace-nowrap">提及率图示</th>
                      <th className="py-2 font-medium whitespace-nowrap">文章引用命中率</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border-subtle">
                    {data.trend_series.map((bucket) => (
                      <tr key={bucket.bucket_key}>
                        <td className="py-2 pr-3 font-medium text-text-primary">{bucket.label}</td>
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
                        <td className="py-2 tabular-nums text-text-primary">
                          {formatRate(bucket.citation_hit_rate)}
                          <span className="ml-1 text-text-tertiary">
                            ({bucket.citation_numerator}/{bucket.citation_denominator})
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </Panel>

        <Panel description="按平台与采集方式独立统计，不跨方式直接平均。" title="分平台表现">
          {surfaceColumns.length === 0 ? (
            <p className="py-6 text-center text-sm text-text-muted">当前周期暂无分平台有效样本。</p>
          ) : (
            <div className="space-y-5">
              <div className="flex items-center gap-5 text-[11px] text-text-muted">
                <span className="inline-flex items-center gap-1.5">
                  <span aria-hidden="true" className="inline-block size-2 rounded-[2px] bg-[var(--chart-1)]" />
                  自然提及
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span aria-hidden="true" className="inline-block size-2 rounded-[2px] bg-[var(--chart-2)]" />
                  文章引用
                </span>
              </div>

              <div className="space-y-5">
                {surfaceColumns.map((row, idx) => {
                  const mentionPct =
                    row.natural_mention_rate === null || row.natural_mention_rate === undefined
                      ? 0
                      : Math.round(row.natural_mention_rate * 1000) / 10;
                  const citePct =
                    row.citation_hit_rate === null || row.citation_hit_rate === undefined
                      ? 0
                      : Math.round(row.citation_hit_rate * 1000) / 10;
                  return (
                    <div className="space-y-2.5" key={`${row.surface_id}-${row.collection_mode}`}>
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div className="flex items-center gap-2">
                          <span
                            aria-hidden="true"
                            className={cn(
                              'inline-flex size-6 items-center justify-center rounded-[6px] text-[11px] font-semibold',
                              idx % 2 === 0
                                ? 'bg-info-surface text-info'
                                : 'bg-success-surface text-success',
                            )}
                          >
                            {row.platform_name.slice(0, 1)}
                          </span>
                          <strong className="font-semibold text-text-primary">{row.platform_name}</strong>
                          <Badge variant="outline">
                            {collectionModeLabels[row.collection_mode] ?? row.collection_mode}
                          </Badge>
                        </div>
                        <span className="text-[11px] tabular-nums text-text-muted">
                          {row.mention_denominator} 条有效回答
                        </span>
                      </div>

                      <div className="space-y-1.5">
                        <div className="flex items-center gap-2.5 text-[11px]">
                          <span className="w-8 shrink-0 text-text-muted">提及</span>
                          <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-chart-track">
                            <div
                              className="h-full rounded-full bg-[var(--chart-1)] transition-[width] duration-200 ease-out"
                              style={{ width: `${mentionPct}%` }}
                            />
                          </div>
                          <span className="w-24 shrink-0 text-right tabular-nums text-text-secondary">
                            {formatRate(row.natural_mention_rate)} ({row.mention_numerator}/{row.mention_denominator})
                          </span>
                        </div>
                        <div className="flex items-center gap-2.5 text-[11px]">
                          <span className="w-8 shrink-0 text-text-muted">引用</span>
                          <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-chart-track">
                            <div
                              className="h-full rounded-full bg-[var(--chart-2)] transition-[width] duration-200 ease-out"
                              style={{ width: `${citePct}%` }}
                            />
                          </div>
                          <span className="w-24 shrink-0 text-right tabular-nums text-text-secondary">
                            {formatRate(row.citation_hit_rate)} ({row.citation_numerator}/{row.citation_denominator})
                          </span>
                        </div>
                      </div>

                      {(row.needs_review_count > 0 || row.failed_count > 0) && (
                        <div className="flex flex-wrap gap-1.5 pt-0.5">
                          {row.needs_review_count > 0 && (
                            <Badge variant="warning">待判断 {row.needs_review_count}</Badge>
                          )}
                          {row.failed_count > 0 && (
                            <Badge variant="destructive">采集异常 {row.failed_count}</Badge>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              <div className="rounded-r-[var(--radius-control)] border-l-2 border-info-border bg-surface-raised/70 px-4 py-3 text-xs leading-relaxed text-text-secondary">
                不同平台与采集方式（人工/API/浏览器）均独立分项统计，便于安排下一轮内容与采样工作。
              </div>
            </div>
          )}
        </Panel>
      </div>

      {/* 被引用文章表现 + 核心问题覆盖矩阵（64/36 双栏） */}
      <div className={cn('grid gap-5', !isPrint && 'xl:grid-cols-[minmax(0,1.72fr)_minmax(20rem,1fr)]')}>
        <Panel
          action={
            !isPrint ? (
              <Link className={buttonVariants({ size: 'sm', variant: 'ghost' })} to="/articles">
                全部文章
              </Link>
            ) : undefined
          }
          description="从回答中的链接追溯到具体发布记录（按发布 URL 归因）"
          flush
          title="已发布文章引用表现"
        >
          {data.article_performance.length === 0 ? (
            <p className="px-6 py-8 text-sm text-text-muted">
              当前周期暂无已确认或精确匹配的文章引用记录。
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-y border-border-subtle bg-surface-raised text-[11px] text-text-tertiary">
                    <th className="px-4 py-3 font-medium whitespace-nowrap">文章与发布链接</th>
                    <th className="px-3 py-3 font-medium whitespace-nowrap">平台</th>
                    <th className="px-3 py-3 font-medium whitespace-nowrap">核验状态</th>
                    <th className="px-3 py-3 font-medium whitespace-nowrap">被引样本</th>
                    <th className="px-3 py-3 font-medium whitespace-nowrap">首次观察</th>
                    {!isPrint && <th className="px-4 py-3 text-right font-medium whitespace-nowrap">证据</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-border-subtle">
                  {data.article_performance.map((row) => (
                    <tr className="hover:bg-surface-hover" key={row.article_publication_id}>
                      <td className="px-4 py-3.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-medium text-text-primary">{row.article_title}</span>
                          {row.is_first_cited_in_period && <Badge variant="success">本期首次被引</Badge>}
                        </div>
                        <a
                          className="mt-1 block max-w-[18rem] truncate font-mono text-[11px] text-primary hover:underline xl:max-w-[22rem]"
                          href={row.final_url}
                          rel="noreferrer"
                          target="_blank"
                        >
                          {row.final_url}
                        </a>
                      </td>
                      <td className="px-3 py-3.5 whitespace-nowrap text-text-secondary">
                        {row.platform_name}
                      </td>
                      <td className="px-3 py-3.5 whitespace-nowrap">
                        <Badge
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
                      <td className="px-3 py-3.5 font-semibold whitespace-nowrap tabular-nums text-text-primary">
                        {row.cited_run_count} 次
                      </td>
                      <td className="px-3 py-3.5 whitespace-nowrap tabular-nums text-text-muted">
                        {formatShortDateTime(row.first_cited_at)}
                      </td>
                      {!isPrint && (
                        <td className="px-4 py-3.5 text-right whitespace-nowrap">
                          {onInspectEvidence && (row.sample_run_ids?.length ?? 0) > 0 && (
                            <button
                              className="text-xs font-medium text-primary hover:underline"
                              onClick={() =>
                                onInspectEvidence({
                                  title: `文章引用：${row.article_title}`,
                                  params: { article_publication_id: row.article_publication_id },
                                })
                              }
                              type="button"
                            >
                              查看被引回答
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

        <Panel
          description={
            isPrint ? '未采样与已采未命中分别保留' : '点击已采样单元格查看原始回答与引用证据'
          }
          title="核心问题 × 平台覆盖矩阵"
        >
          {data.question_platform_matrix.length === 0 ? (
            <p className="py-6 text-center text-sm text-text-muted">当前周期暂无矩阵数据。</p>
          ) : (
            <div className="space-y-3">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-border-subtle text-[11px] text-text-tertiary">
                      <th className="py-2 pr-3 font-medium">核心问题</th>
                      {data.question_platform_matrix[0]?.cells.map((cell) => (
                        <th className="px-1.5 py-2 text-center font-medium" key={cell.surface_id}>
                          {cell.platform_name}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border-subtle">
                    {data.question_platform_matrix.map((row) => (
                      <tr key={row.prompt_variant_id}>
                        <td className="max-w-[14rem] py-2.5 pr-3 leading-snug font-medium text-text-primary">
                          {row.prompt_text}
                        </td>
                        {row.cells.map((cell) => {
                          const runIds = cell.run_ids ?? [];
                          const clickable = Boolean(onInspectEvidence && runIds.length > 0 && !isPrint);
                          const inferredStatus =
                            cell.cell_status ??
                            (cell.valid_count > 0
                              ? cell.mention_hit_count > 0
                                ? 'HIT'
                                : 'MISSED'
                              : cell.needs_review_count > 0
                                ? 'NEEDS_REVIEW'
                                : cell.failed_count > 0
                                  ? 'FAILED'
                                  : 'UNSAMPLED');
                          const nonSampled =
                            inferredStatus === 'UNMONITORED' || inferredStatus === 'UNSAMPLED';
                          const cellTone =
                            inferredStatus === 'HIT'
                              ? 'border border-success-border/70 bg-success-surface text-success hover:brightness-95'
                              : inferredStatus === 'NEEDS_REVIEW'
                                ? 'border border-warning-border/70 bg-warning-surface text-warning hover:brightness-95'
                                : inferredStatus === 'FAILED'
                                  ? 'border border-danger-border/70 bg-danger-surface text-danger hover:brightness-95'
                                  : inferredStatus === 'MISSED'
                                    ? 'border border-border-subtle bg-surface-raised text-text-secondary hover:bg-neutral-surface'
                                    : 'bg-neutral-surface text-text-muted';
                          const primaryCellText =
                            inferredStatus === 'NEEDS_REVIEW'
                              ? `待判断 ${cell.needs_review_count}`
                              : inferredStatus === 'FAILED'
                                ? `异常 ${cell.failed_count}`
                                : `提及 ${cell.mention_hit_count}/${cell.valid_count}`;

                          return (
                            <td className="px-1.5 py-2 text-center align-middle" key={cell.surface_id}>
                              {nonSampled ? (
                                <span className="inline-block rounded-[5px] bg-neutral-surface px-2 py-1.5 text-[11px] text-text-muted">
                                  {inferredStatus === 'UNMONITORED' ? '未监测' : '未采样'}
                                </span>
                              ) : clickable ? (
                                <button
                                  className={cn(
                                    'w-full min-w-[5.25rem] rounded-[6px] px-2 py-1.5 text-center transition-colors focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50',
                                    cellTone,
                                  )}
                                  onClick={() =>
                                    onInspectEvidence?.({
                                      title: `${row.prompt_text} · ${cell.platform_name}`,
                                      params: { run_id: runIds },
                                    })
                                  }
                                  type="button"
                                >
                                  <span className="block font-medium tabular-nums">
                                    {primaryCellText}
                                  </span>
                                  <span className="mt-0.5 block text-[10px] opacity-85 tabular-nums">
                                    引用 {cell.citation_hit_count}
                                    {inferredStatus !== 'NEEDS_REVIEW' && cell.needs_review_count > 0
                                      ? ` · 待判 ${cell.needs_review_count}`
                                      : ''}
                                    {inferredStatus !== 'FAILED' && cell.failed_count > 0
                                      ? ` · 异常 ${cell.failed_count}`
                                      : ''}
                                  </span>
                                </button>
                              ) : (
                                <div className={cn('rounded-[6px] px-2 py-1.5 tabular-nums', cellTone)}>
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
              <p className="text-[11px] text-text-muted">
                命中指至少一次自然提及；未监测、未采样、待判断、异常与已采未命中分别保留。
              </p>
            </div>
          )}
        </Panel>
      </div>

      {/* 次级指标、采样数据质量、以及独立专项问题区 */}
      <div className="grid gap-4 lg:grid-cols-3">
        <Panel title="次级指标：明确推荐率">
          <div className="flex items-baseline gap-2">
            <span className="text-2xl font-bold tabular-nums text-text-primary">
              {formatRate(cards.recommendation_rate.rate)}
            </span>
            <span className="text-xs tabular-nums text-text-muted">
              （{cards.recommendation_rate.numerator}/{cards.recommendation_rate.denominator}）
            </span>
          </div>
          <p className="mt-2 text-xs text-text-tertiary">
            无法判断/未填：{cards.recommendation_unknown_count} 条（不计入否定推荐）
          </p>
        </Panel>

        <Panel
          action={
            <span className="text-[11px] tabular-nums text-text-tertiary">
              {formatShortDateTime(data.period_from)} — {formatShortDateTime(data.period_to)}
            </span>
          }
          className="lg:col-span-2"
          description="工作量辅助指标，与上方 GEO 效果分拆，不合成综合分"
          title="采样完成与数据质量"
        >
          <div className="flex flex-wrap gap-2">
            <Badge variant="success">
              有效完成 {quality.completed_valid_count} / 计划 {quality.planned_total}
            </Badge>
            <Badge variant={quality.needs_review_count > 0 ? 'warning' : 'outline'}>
              待判断 {quality.needs_review_count}
            </Badge>
            <Badge variant="outline">待采集 {quality.pending_count}</Badge>
            <Badge variant={quality.failed_count > 0 ? 'destructive' : 'outline'}>
              采集异常 {quality.failed_count}
            </Badge>
            <Badge variant="outline">已改问排除 {quality.query_modified_excluded_count}</Badge>
            <Badge variant="outline">探索性排除 {quality.exploratory_excluded_count}</Badge>
            <Badge variant="info">历史补录 {quality.backfill_count}</Badge>
          </div>
        </Panel>
      </div>

      <section className="grid gap-4 md:grid-cols-2">
        <Panel
          action={<span className="text-[11px] text-text-tertiary">独立展示，不计入自然提及率</span>}
          title="品牌 / 型号定向问题"
        >
          <p className="text-xs leading-relaxed tabular-nums text-text-secondary">
            总采样 {data.brand_model_section.total_runs} · 有效完成{' '}
            {data.brand_model_section.valid_completed_runs} · 提及命中{' '}
            {data.brand_model_section.mention_hit_runs} · 引用命中{' '}
            {data.brand_model_section.citation_hit_runs} · 待判断{' '}
            {data.brand_model_section.needs_review_runs}
          </p>
        </Panel>

        <Panel
          action={<span className="text-[11px] text-text-tertiary">独立展示，不计入自然提及率</span>}
          title="文章定位核查"
        >
          <p className="text-xs leading-relaxed tabular-nums text-text-secondary">
            总采样 {data.article_lookup_section.total_runs} · 有效完成{' '}
            {data.article_lookup_section.valid_completed_runs} · 引用定位命中{' '}
            {data.article_lookup_section.citation_hit_runs} · 待判断{' '}
            {data.article_lookup_section.needs_review_runs}
          </p>
        </Panel>
      </section>
    </div>
  );
}
