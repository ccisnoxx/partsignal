import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeftIcon, RefreshCwIcon } from 'lucide-react';

import { InlineBanner } from '@/design-system/feedback/inline-banner';
import { PageHeader } from '@/design-system/layout/page-header';
import { Badge } from '@/design-system/primitives/badge';
import { Button } from '@/design-system/primitives/button';
import { Skeleton } from '@/design-system/primitives/skeleton';
import { Panel } from '@/design-system/workspace/panel';
import {
  ChecklistApiError,
  checklistKeys,
  manualEntryContextQueryOptions,
  type DailyChecklistItem,
  type ManualEntryContext,
  type RunStatus,
} from './daily-checklist.api';
import { DailyChecklistCapture } from './daily-checklist-capture';

type Props = {
  runId: string;
  csrfToken: string | null;
  onReturnToChecklist: (completedStatus?: RunStatus) => void;
};

function manualEntryContextToChecklistItem(ctx: ManualEntryContext): DailyChecklistItem {
  const { prompt, profile } = ctx.input_snapshot;
  const webSearchPolicy =
    profile.collection_mode === 'MANUAL' ? profile.web_search_policy : 'OPTIONAL';

  return {
    run_id: ctx.run_id,
    batch_id: ctx.batch_id,
    plan_id: null,
    plan_name: null,
    prompt_variant_id: prompt.id,
    prompt_text: prompt.prompt_text,
    prompt_category: prompt.mention_mode === 'BRANDED' ? 'BRAND_MODEL' : 'NATURAL_DEMAND',
    prompt_priority: prompt.priority,
    collection_profile_id: profile.id,
    profile_name: profile.name,
    platform_name: profile.surface.name,
    web_search_policy: webSearchPolicy,
    require_screenshot: ctx.require_screenshot,
    status: 'PENDING',
    revision: ctx.run_revision,
    entry_kind: 'PLAN_STANDARD',
    is_backfill: false,
    backfill_source: null,
    assignee_id: null,
    assignee_name: null,
    target_article_publication_id: null,
    effective_at: new Date().toISOString(),
    collected_at: null,
    query_modified: false,
    error_code: null,
    error_summary: null,
    has_answer: false,
    has_brand_or_product_mention: null,
    linked_article_count: 0,
    pending_candidate_link_count: 0,
  };
}

export function DailyChecklistRunEntryPage({ runId, csrfToken, onReturnToChecklist }: Props) {
  const queryClient = useQueryClient();
  const contextQuery = useQuery(manualEntryContextQueryOptions(runId));

  async function handleCompleted(finalStatus: RunStatus) {
    await queryClient.invalidateQueries({ queryKey: checklistKeys.all });
    queryClient.removeQueries({ queryKey: checklistKeys.manualEntry(runId) });
    onReturnToChecklist(finalStatus);
  }

  if (contextQuery.isLoading) {
    return (
      <div className="space-y-6">
        <PageHeader
          actions={(
            <Button onClick={() => onReturnToChecklist()} size="sm" type="button" variant="outline">
              <ArrowLeftIcon aria-hidden="true" className="size-3.5" />
              返回今日监测
            </Button>
          )}
          description="正在从服务端恢复该监测运行的冻结问题与采集配置上下文…"
          meta={
            <Badge className="font-mono" variant="outline">
              RUN {runId.slice(0, 8)}
            </Badge>
          }
          title="人工观测录入"
        />
        <Panel>
          <div aria-busy="true" className="space-y-3">
            <Skeleton className="h-8 w-2/3 rounded-[var(--radius-control)]" />
            <Skeleton className="h-36 w-full rounded-[var(--radius-panel)]" />
            <Skeleton className="h-16 w-full rounded-[var(--radius-control)]" />
          </div>
        </Panel>
      </div>
    );
  }

  if (contextQuery.isError || !contextQuery.data) {
    const err = contextQuery.error;
    const isTerminalOrConflict =
      err instanceof ChecklistApiError && (err.status === 409 || err.status === 404);
    const isNonRetryable =
      isTerminalOrConflict
      || (err instanceof ChecklistApiError && (err.status === 422 || err.status === 403));
    const errorText = err instanceof Error ? err.message : '无法加载该人工录入任务';

    return (
      <div className="space-y-6">
        <PageHeader
          actions={(
            <Button onClick={() => onReturnToChecklist()} size="sm" type="button" variant="outline">
              <ArrowLeftIcon aria-hidden="true" className="size-3.5" />
              返回今日监测
            </Button>
          )}
          description="人工录入上下文由服务端持久化 Run 事实驱动，可安全刷新恢复。"
          meta={
            <Badge className="font-mono" variant="outline">
              RUN {runId.slice(0, 8)}
            </Badge>
          }
          title="人工观测录入"
        />
        <InlineBanner
          actions={(
            <div className="flex flex-wrap gap-2">
              {!isNonRetryable && (
                <Button
                  onClick={() => void contextQuery.refetch()}
                  size="sm"
                  type="button"
                  variant="outline"
                >
                  <RefreshCwIcon aria-hidden="true" className="size-3.5" />
                  重试加载
                </Button>
              )}
              <Button onClick={() => onReturnToChecklist()} size="sm" type="button">
                返回今日监测
              </Button>
            </div>
          )}
          role="alert"
          tone={isTerminalOrConflict ? 'warning' : 'danger'}
        >
          {isTerminalOrConflict
            ? `${errorText}（该记录可能已完成提交、取消或不存在，无需重复录入）`
            : errorText}
        </InlineBanner>
      </div>
    );
  }

  const ctx = contextQuery.data;
  const item = manualEntryContextToChecklistItem(ctx);

  return (
    <div className="space-y-4">
      {ctx.collection_blockers.length > 0 && (
        <InlineBanner role="alert" tone="warning">
          当前采集配置存在阻断条件（
          {ctx.collection_blockers.map((b) => b.code).join('、')}
          ），正式提交将被服务端拒绝，请先在采集配置中解除阻断。
        </InlineBanner>
      )}
      {ctx.draft && (
        <InlineBanner role="status" tone="info">
          已从服务端恢复先前保存的草稿（修订 v{ctx.draft.draft_revision}），可继续核对编辑后正式提交。
        </InlineBanner>
      )}
      <DailyChecklistCapture
        csrfToken={csrfToken}
        expectedDraftRevision={ctx.draft_revision}
        initialDraft={ctx.draft}
        item={item}
        key={`${ctx.run_id}:${ctx.draft_revision}`}
        onClose={() => onReturnToChecklist()}
        onCompleted={handleCompleted}
      />
    </div>
  );
}
