import { useQuery } from '@tanstack/react-query';
import { ArrowRightIcon, CheckCircle2Icon } from 'lucide-react';

import { ShareBar } from '@/design-system/data-viz/data-viz';
import { InlineBanner } from '@/design-system/feedback/inline-banner';
import { PageHeader } from '@/design-system/layout/page-header';
import { Badge } from '@/design-system/primitives/badge';
import { Button } from '@/design-system/primitives/button';
import { Skeleton } from '@/design-system/primitives/skeleton';
import { WorkflowLoopBar } from '@/design-system/workspace/workflow-loop-bar';
import type { components } from '@/shared/api/generated/schema';
import { cn } from '@/shared/lib/utils';
import { pageEyebrows, type WorkflowLoopStageKey } from '@/shared/ui-copy';
import { workbenchQueryOptions } from './workbench.api';
import { WorkbenchInboxSection } from './workbench-inbox-section';
import { WorkbenchOperationsMetricsButton } from './workbench-operations-metrics-dialog';
import {
  attentionPresentations,
  formatWorkbenchDateTime,
  formatWorkbenchRate,
  geoRateLabels,
  healthDomainLabels,
  healthStatusPresentations,
  resolveWorkbenchCounts,
} from './workbench.model';

type WorkbenchAggregate = components['schemas']['WorkbenchAggregate'];
type WorkbenchWorkflowHealth = components['schemas']['WorkbenchWorkflowHealth'];
type GeoRateKey = keyof typeof geoRateLabels;

function WorkbenchPage() {
  const aggregate = useQuery(workbenchQueryOptions());

  if (aggregate.isPending) return <WorkbenchLoading />;
  if (!aggregate.data) {
    return (
      <section className="min-w-0 space-y-4">
        <PageHeader title="工作台" />
        <InlineBanner
          actions={
            <Button onClick={() => void aggregate.refetch()} size="sm" type="button" variant="outline">
              重试
            </Button>
          }
          title="工作台读取失败"
          tone="danger"
        >
          {errorMessage(aggregate.error)}
        </InlineBanner>
      </section>
    );
  }

  return <WorkbenchContent data={aggregate.data} />;
}

function resolveWorkbenchLoopState(data: WorkbenchAggregate): {
  currentStage: WorkflowLoopStageKey;
  nextTask: string;
} {
  const counts = data.actionable_counts;
  if (counts.fact_reviews.value > 0) {
    return { currentStage: 'facts', nextTask: `审核 ${counts.fact_reviews.value} 项产品事实` };
  }
  if (counts.content_reviews.value > 0) {
    return { currentStage: 'review', nextTask: `处理 ${counts.content_reviews.value} 项待审核内容` };
  }
  if (counts.publication_actions.value > 0 || counts.publication_verifications.value > 0) {
    const totalPub = counts.publication_actions.value + counts.publication_verifications.value;
    return { currentStage: 'publishing', nextTask: `跟进 ${totalPub} 项发布与核验任务` };
  }
  if (counts.content_issues.value > 0) {
    return { currentStage: 'publishing', nextTask: `处理 ${counts.content_issues.value} 项发布后问题` };
  }
  if (counts.geo_accuracy_issues.value > 0) {
    return { currentStage: 'monitoring', nextTask: `核查 ${counts.geo_accuracy_issues.value} 项 GEO 准确性异常` };
  }
  return { currentStage: 'monitoring', nextTask: '进入今日监测或查看优化机会' };
}

function WorkbenchContent({ data }: { data: WorkbenchAggregate }) {
  const countCards = resolveWorkbenchCounts(data.actionable_counts);
  const healthDomains = Object.keys(healthDomainLabels) as Array<keyof WorkbenchWorkflowHealth>;
  const loopState = resolveWorkbenchLoopState(data);

  return (
    <section aria-labelledby="workbench-title" className="min-w-0 space-y-6">
      <PageHeader
        actions={<WorkbenchOperationsMetricsButton />}
        description="集中处理今日待办、待审核、待发布、异常监测与待处理机会，推进产品事实到复测的完整闭环。"
        eyebrow={pageEyebrows.workbench}
        meta={<span className="font-mono text-xs tabular-nums">聚合生成于 {formatWorkbenchDateTime(data.generated_at)}</span>}
        title="今日工作"
        titleId="workbench-title"
      />

      <WorkflowLoopBar
        currentStage={loopState.currentStage}
        mode="focus"
        nextTask={loopState.nextTask}
        stageLinks={{
          facts: data.actionable_counts.fact_reviews.href,
          content: '/content/tasks',
          review: data.actionable_counts.content_reviews.href,
          publishing: data.actionable_counts.publication_verifications.href,
          monitoring: '/geo/today',
          optimization: '/geo/opportunities',
          retest: '/geo/runs',
        }}
        title="今日处理重点"
      />

      <WorkbenchInboxSection />

      <section aria-labelledby="workbench-counts-title" className="space-y-3">
        <SectionHeading description="数量与入口均来自服务端聚合投影。" id="workbench-counts-title">
          需要处理
        </SectionHeading>
        <div className="grid min-w-0 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
          {countCards.map((card) => {
            const active = card.value > 0;
            return (
              <article
                className={cn(
                  'relative flex min-w-0 flex-col justify-between gap-2.5 overflow-hidden rounded-[var(--radius-panel)] border p-4 transition-colors',
                  active
                    ? 'border-border-subtle/95 bg-surface-panel shadow-[var(--shadow-panel)]'
                    : 'border-border-subtle/75 bg-surface-panel/65',
                )}
                data-workbench-count={card.key}
                key={card.key}
              >
                {active && (
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-x-0 top-0 h-[2.5px] bg-chart-1"
                  />
                )}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs font-medium text-text-secondary">{card.label}</p>
                    {active && <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-chart-1" />}
                  </div>
                  <p
                    className={cn(
                      'type-kpi text-[26px]',
                      active ? 'text-text-primary' : 'text-text-muted/80',
                    )}
                  >
                    {card.value}
                  </p>
                </div>
                <ul className="space-y-1 border-t border-border-subtle/80 pt-2">
                  {card.links.map((link) => (
                    <li className="min-w-0" key={`${link.label}:${link.href}`}>
                      <a
                        className="workbench-action-link group inline-flex min-h-11 max-w-full items-center gap-1 text-xs font-medium text-primary underline-offset-4 hover:underline sm:min-h-7"
                        href={link.href}
                      >
                        <span className="break-words">{link.label}</span>
                        <ArrowRightIcon
                          aria-hidden="true"
                          className="size-3 shrink-0 transition-transform group-hover:translate-x-0.5"
                        />
                      </a>
                    </li>
                  ))}
                </ul>
              </article>
            );
          })}
        </div>
      </section>

      <div className="grid min-w-0 items-start gap-6 xl:grid-cols-[minmax(0,1fr)_22rem]">
        <section aria-labelledby="workbench-attention-title" className="min-w-0 space-y-3">
          <SectionHeading
            description="按服务端返回顺序展示最近需要人工关注的事项。"
            id="workbench-attention-title"
          >
            关注队列
          </SectionHeading>
          {data.recent_attention_items.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2 rounded-[var(--radius-panel)] border border-dashed border-border-default bg-surface-panel/70 px-6 py-10 text-center">
              <CheckCircle2Icon aria-hidden="true" className="size-6 text-success" />
              <p className="text-sm font-medium text-text-secondary">当前没有需要关注的事项。</p>
            </div>
          ) : (
            <ul className="divide-y divide-border-subtle overflow-hidden rounded-[var(--radius-panel)] border border-border-subtle/95 bg-surface-panel shadow-[var(--shadow-panel)]">
              {data.recent_attention_items.map((item) => {
                const presentation = attentionPresentations[item.category];
                return (
                  <li className="min-w-0" key={`${item.category}:${item.resource_id}`}>
                    <a
                      className="workbench-attention-link group flex min-w-0 items-start justify-between gap-3 p-4 transition-colors hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-inset focus-visible:ring-ring/50"
                      href={item.href}
                    >
                      <div className="min-w-0 flex-1 space-y-1.5">
                        <div className="flex min-w-0 flex-wrap items-center gap-2">
                          <Badge dot variant={presentation.tone}>{presentation.label}</Badge>
                          <span className="min-w-0 break-words text-sm font-semibold text-text-primary transition-colors group-hover:text-primary">
                            {item.title}
                          </span>
                        </div>
                        <p className="break-words text-[13px] text-text-secondary">{item.summary}</p>
                        <time
                          className="block font-mono text-[11.5px] tabular-nums text-text-tertiary"
                          dateTime={item.occurred_at}
                        >
                          {formatWorkbenchDateTime(item.occurred_at)}
                        </time>
                      </div>
                      <ArrowRightIcon
                        aria-hidden="true"
                        className="mt-1 size-4 shrink-0 text-text-muted transition-transform group-hover:translate-x-0.5 group-hover:text-primary"
                      />
                    </a>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <div className="min-w-0 space-y-6">
          <section aria-labelledby="workbench-health-title" className="min-w-0 space-y-3">
            <SectionHeading
              description="状态与说明直接来自服务端流程健康汇总。"
              id="workbench-health-title"
            >
              流程健康
            </SectionHeading>
            <div className="divide-y divide-border-subtle overflow-hidden rounded-[var(--radius-panel)] border border-border-subtle/95 bg-surface-panel shadow-[var(--shadow-panel)]">
              {healthDomains.map((domain) => {
                const health = data.workflow_health[domain];
                const status = healthStatusPresentations[health.status];
                return (
                  <article className="min-w-0 space-y-1.5 px-4 py-3.5" key={domain}>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="text-[13.5px] font-semibold text-text-primary">{healthDomainLabels[domain]}</h3>
                      <Badge dot variant={status.tone}>{status.label}</Badge>
                    </div>
                    <p className="break-words text-xs leading-relaxed text-text-secondary">{health.summary}</p>
                  </article>
                );
              })}
            </div>
          </section>

          <section aria-labelledby="workbench-geo-title" className="min-w-0 space-y-3">
            <div className="flex items-end justify-between gap-2">
              <SectionHeading
                description={`${data.geo_summary.window.date_from} 至 ${data.geo_summary.window.date_to}`}
                id="workbench-geo-title"
              >
                30 日 GEO 摘要
              </SectionHeading>
              <a
                className="mb-1 shrink-0 text-xs font-medium text-primary underline-offset-4 hover:underline"
                href="/geo/overview"
              >
                进入分析中心
              </a>
            </div>
            <dl className="divide-y divide-border-subtle overflow-hidden rounded-[var(--radius-panel)] border border-border-subtle/95 bg-surface-panel shadow-[var(--shadow-panel)]">
              {(Object.keys(geoRateLabels) as GeoRateKey[]).map((key) => {
                const rate = data.geo_summary[key];
                return (
                  <div className="min-w-0 space-y-2 p-4" key={key}>
                    <div className="flex items-baseline justify-between gap-2">
                      <dt className="text-[13px] font-medium text-text-secondary">{geoRateLabels[key]}</dt>
                      <dd className="font-mono text-lg font-semibold tabular-nums text-text-primary">
                        {formatWorkbenchRate(rate)}
                      </dd>
                    </div>
                    <ShareBar value={rate.value} />
                    <p className="font-mono text-[11.5px] tabular-nums text-text-tertiary">
                      {rate.numerator} / {rate.denominator}
                    </p>
                  </div>
                );
              })}
            </dl>
          </section>
        </div>
      </div>
    </section>
  );
}

function SectionHeading({
  children,
  description,
  id,
}: {
  children: string;
  description: string;
  id: string;
}) {
  return (
    <div className="space-y-0.5">
      <h2 className="type-section-title text-text-primary" id={id}>{children}</h2>
      <p className="text-xs text-text-secondary">{description}</p>
    </div>
  );
}

function WorkbenchLoading() {
  return (
    <section aria-busy="true" aria-label="正在读取工作台" className="min-w-0 space-y-6">
      <div className="space-y-2">
        <h1 className="type-page-title">工作台</h1>
        <p className="text-sm text-text-secondary">正在读取工作台…</p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
        {Array.from({ length: 6 }, (_, index) => <Skeleton className="h-32 rounded-[var(--radius-panel)]" key={index} />)}
      </div>
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_22rem]">
        <Skeleton className="h-72 rounded-[var(--radius-panel)]" />
        <div className="space-y-6">
          <Skeleton className="h-48 rounded-[var(--radius-panel)]" />
          <Skeleton className="h-52 rounded-[var(--radius-panel)]" />
        </div>
      </div>
    </section>
  );
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : '读取工作台失败，请重试。';
}

export { WorkbenchPage };
