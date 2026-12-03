import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/design-system/primitives/dialog';

import {
  capturePrincipalContinuation,
  type PrincipalContinuation,
} from '@/app/auth/principal-epoch';
import { RowActions } from '@/design-system/data-table/row-actions';
import { Badge } from '@/design-system/primitives/badge';
import { Button } from '@/design-system/primitives/button';
import { Skeleton } from '@/design-system/primitives/skeleton';
import { DetailSection } from '@/design-system/workspace/detail-section';
import { Timeline, type TimelineItem } from '@/design-system/workspace/timeline';
import { productsKeys } from '@/domains/product/product.api';
import { AppLink } from '@/shared/router/app-link';
import {
  deleteGeoObservation,
  GeoRequestError,
  geoKeys,
  geoObservationDetailQueryOptions,
} from './geo.api';
import {
  resolveGeoObservationOverflowActions,
  resolveGeoObservationPrimaryAction,
} from './geo-observation-actions';
import {
  accuracyLabels,
  citationSourceTypeLabels,
  formatAccuracy,
  formatAvailableActions,
  formatBoolean,
  formatObservationTime,
  primaryTaskLabels,
  recommendationLabels,
  selectedManualHistory,
  tailManualHistory,
  workflowStageLabels,
  type GeoObservationDetail,
  type LegacyGeoObservationDetail,
  type ManualHistoryItem,
  type ManualGeoObservationDetail,
} from './geo-observation-detail.model';

type GeoObservationDetailPageProps = {
  csrfToken: string | null;
  observationId: string;
  onDeleted: () => Promise<void>;
};

function GeoObservationDetailPage(props: GeoObservationDetailPageProps) {
  return <GeoObservationDetailSession key={props.observationId.toLowerCase()} {...props} />;
}

function GeoObservationDetailSession({ csrfToken, observationId, onDeleted }: GeoObservationDetailPageProps) {
  const queryClient = useQueryClient();
  const [deleteIntent, setDeleteIntent] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const [acknowledgedErrors, setAcknowledgedErrors] = useState(0);
  const [deleted, setDeleted] = useState(false);
  const [navigationError, setNavigationError] = useState<string | null>(null);
  const mounted = useRef(true);
  const commandPending = useRef(false);
  const focusReturn = useRef<HTMLElement | null>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const options = geoObservationDetailQueryOptions(observationId);
  const detail = useQuery({
    ...options,
    enabled: !deleted,
    refetchOnWindowFocus: (query) => (query.state.status !== 'error' && !conflict && !deleted
      ? 'always' : false),
  });
  const remove = useMutation({
    mutationFn: ({ target }: {
      continuation: PrincipalContinuation;
      target: { id: string; detailIds: string[]; productId: string };
    }) => (
      deleteGeoObservation(target.id, csrfToken)
    ),
    onSuccess: async (_, { continuation, target }) => {
      if (!continuation.isCurrent()) return;
      if (mounted.current) { setDeleted(true); setDeleteIntent(null); }
      // 提交时固定链身份；卸载后仍清理原链，不能使用新路由的 Product 或节点。
      await Promise.all(target.detailIds.map((id) => queryClient.cancelQueries({
        queryKey: geoKeys.detail(id), exact: true,
      })));
      if (!continuation.isCurrent()) return;
      void Promise.allSettled([
        ...target.detailIds.map((id) => queryClient.invalidateQueries({
          queryKey: geoKeys.detail(id), refetchType: 'none',
        })),
        queryClient.invalidateQueries({ queryKey: geoKeys.lists() }),
        queryClient.invalidateQueries({ queryKey: geoKeys.insights() }),
        queryClient.invalidateQueries({ queryKey: geoKeys.topicLists() }),
        queryClient.invalidateQueries({ queryKey: productsKeys.detail(target.productId) }),
      ]);
      if (!continuation.isCurrent() || !mounted.current) return;
      try {
        await onDeleted();
        if (!continuation.isCurrent()) return;
      } catch (error) {
        if (continuation.isCurrent() && mounted.current) setNavigationError(errorMessage(error));
      }
    },
  });

  async function reloadDetail() {
    setDeleteIntent(null);
    const result = await detail.refetch();
    if (!mounted.current || result.isError) return;
    setAcknowledgedErrors(queryClient.getQueryState(options.queryKey)?.errorUpdateCount ?? 0);
    setConflict(false);
    remove.reset();
  }

  async function confirmDelete() {
    const state = queryClient.getQueryState<GeoObservationDetail>(options.queryKey);
    if (commandPending.current || conflict || deleted || !deleteIntent
      || (state?.errorUpdateCount ?? 0) > acknowledgedErrors
      || state?.status !== 'success' || state.fetchStatus !== 'idle' || !state.data) return;
    const current = detailView(state.data);
    if (current.actionTargetId !== deleteIntent || !current.actions.some((action) => action === 'DELETE')) return;
    const continuation = capturePrincipalContinuation(queryClient);
    commandPending.current = true;
    try {
      await remove.mutateAsync({
        continuation,
        target: {
          id: deleteIntent,
          productId: state.data.product.id,
          detailIds: state.data.observation_kind === 'MANUAL_ARTICLE_SEARCH'
            ? state.data.correction_history.map((item) => item.observation.id)
            : [state.data.observation.id],
        },
      });
    } catch (error) {
      if (continuation.isCurrent() && mounted.current && error instanceof GeoRequestError && error.status === 409) {
        setConflict(true);
        setDeleteIntent(null);
      }
    } finally {
      if (continuation.isCurrent()) commandPending.current = false;
    }
  }

  if (deleted) return (
    <section className="space-y-3" role="status">
      <h1 className="type-page-title">GEO 观测已删除</h1>
      <p>完整更正链已删除。</p>
      {navigationError && <p role="alert">返回列表失败：{navigationError}</p>}
      <AppLink href="/geo/observations?page=1&pageSize=20" className="text-link">返回观测列表</AppLink>
    </section>
  );

  if (detail.isPending) return <DetailSkeleton observationId={observationId} />;
  if (!detail.data && detail.error) {
    return <DetailFailure error={detail.error} onRetry={() => void reloadDetail()} />;
  }
  if (!detail.data) return null;

  const view = detailView(detail.data);
  const readFailed = (queryClient.getQueryState(options.queryKey)?.errorUpdateCount ?? 0) > acknowledgedErrors;
  const unavailable = conflict || readFailed || detail.isError || detail.isFetching || remove.isPending;
  const primary = resolveGeoObservationPrimaryAction(view.primaryTask);
  const overflow = resolveGeoObservationOverflowActions({
    actions: view.actions,
    deleting: remove.isPending,
    label: view.queryText,
  }).map((action) => ({
    ...action,
    enabled: action.enabled && !unavailable,
    disabledReason: unavailable ? '请先刷新详情或等待当前操作完成' : action.disabledReason,
    ...(action.command === 'delete-observation' ? { confirmation: 'custom' as const } : {}),
  }));

  function handleCommand(command: string, trigger?: HTMLElement | null) {
    if (command === 'delete-observation') {
      if (unavailable || !view.actions.some((action) => action === 'DELETE')) return;
      focusReturn.current = trigger ?? null;
      remove.reset();
      setDeleteIntent(view.actionTargetId);
      return;
    }
    throw new Error(`历史观测详情收到未知页面命令：${command}`);
  }

  return (
    <article aria-labelledby="geo-observation-detail-title" className="min-w-0 space-y-4">
      <header className="flex min-w-0 flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 space-y-2">
          <p className="type-eyebrow">GEO 历史观测详情</p>
          <div className="flex flex-wrap gap-2">
            <Badge variant="outline">{view.kindLabel}</Badge>
            <Badge variant="info">只读记录</Badge>
            <Badge variant={view.current ? 'success' : 'secondary'}>
              {view.current ? '当前链尾' : '历史记录'}
            </Badge>
          </div>
          <h1 ref={titleRef} tabIndex={-1} className="break-words type-page-title" id="geo-observation-detail-title">
            {view.queryText}
          </h1>
          <p className="break-words text-[13px] text-text-secondary">
            {detail.data.product.label} · {view.platform}
          </p>
        </div>
        <div className="min-w-0 sm:min-w-64">
          <RowActions
            objectLabel={view.queryText}
            onCommand={handleCommand}
            overflow={overflow}
            primary={primary}
          />
        </div>
      </header>

      {detail.error && (
        <InlineError
          message={`刷新失败，已保留当前只读详情：${errorMessage(detail.error)}`}
          onRetry={() => void reloadDetail()}
        />
      )}
      {readFailed && !detail.error && (
        <InlineError message="详情曾刷新失败，请显式重载后再操作。" onRetry={() => void reloadDetail()} retryLabel="重载详情" />
      )}
      {remove.error && (
        <InlineError message={errorMessage(remove.error)} onRetry={() => void reloadDetail()} retryLabel="重载详情" />
      )}

      <Dialog open={deleteIntent !== null} onOpenChange={(open) => {
        if (!open && !remove.isPending) setDeleteIntent(null);
      }}>
        <DialogContent finalFocus={() => focusReturn.current?.isConnected
          ? focusReturn.current : titleRef.current} showCloseButton={!remove.isPending}>
          <DialogHeader>
            <DialogTitle>删除 GEO 观测</DialogTitle>
            <DialogDescription>将永久删除“{view.queryText}”的完整更正链。此操作无法撤销。</DialogDescription>
          </DialogHeader>
          {(unavailable || deleteIntent !== view.actionTargetId || !view.actions.some((action) => action === 'DELETE')) && (
            <p role="status">当前详情已变化或暂不可用，请关闭确认并刷新详情。</p>
          )}
          <DialogFooter>
            <DialogClose render={<Button disabled={remove.isPending} variant="outline" />}>取消</DialogClose>
            <Button variant="destructive" disabled={unavailable || deleteIntent !== view.actionTargetId
              || !view.actions.some((action) => action === 'DELETE')} onClick={() => void confirmDelete()}>
              {remove.isPending ? '删除中…' : '确认删除'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <div className="overflow-hidden rounded-xl border border-border-subtle bg-surface-panel">
        <DetailSection description="服务端投影的只读状态、当前主要任务和可用操作。" title="摘要">
          <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Metadata label="流程阶段" value={workflowStageLabels[view.workflowStage]} />
            <Metadata label="当前主要任务" value={primaryTaskLabels[view.primaryTask]} />
            <Metadata label="当前查看记录" value={view.selectedLabel} />
            <Metadata
              label="可用操作"
              value={formatAvailableActions(view.actions)}
            />
          </dl>
          <details className="mt-3 rounded-lg border border-border-subtle bg-muted/20 px-3 py-2 text-xs text-text-secondary">
            <summary className="cursor-pointer select-none font-medium text-text-muted">技术详情</summary>
            <dl className="mt-2 grid gap-2 font-mono sm:grid-cols-2 lg:grid-cols-3">
              <div><dt className="text-text-muted">workflow_stage</dt><dd>{view.workflowStage}</dd></div>
              <div><dt className="text-text-muted">primary_task</dt><dd>{view.primaryTask}</dd></div>
              <div>
                <dt className="text-text-muted">available_actions</dt>
                <dd>{view.actions.length ? view.actions.join(', ') : 'NONE'}</dd>
              </div>
              <div><dt className="text-text-muted">observation_id</dt><dd className="break-all">{view.selectedId}</dd></div>
              <div><dt className="text-text-muted">recorder_id</dt><dd className="break-all">{view.recorder.id}</dd></div>
            </dl>
          </details>
        </DetailSection>

        <DetailSection title="观测记录" className="scroll-mt-4" description="原记录与所有历史更正均不可原地编辑。">
          <div id="observation-record" className="space-y-5">
            <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2 lg:grid-cols-4">
              <Metadata label="问题主题" value={view.topic ?? '历史未记录'} />
              <Metadata label="产品" value={detail.data.product.label} />
              <Metadata label="GEO 平台" value={view.platform} />
              <Metadata label="观测记录 ID" value={view.selectedId} mono />
              <Metadata label="观测时间" value={<Time value={view.testedAt} />} />
              <Metadata label="创建时间" value={<Time value={view.createdAt} />} />
              <Metadata label="记录人" value={`${view.recorder.display_name}（@${view.recorder.username}）`} />
              <Metadata label="记录人 ID" value={view.recorder.id} mono />
            </dl>
            <TextBlock label="完整问题或搜索词" value={view.queryText} />
          </div>
        </DetailSection>

        <DetailSection className="scroll-mt-4" title="结果事实">
          <div id="results">
            {detail.data.observation_kind === 'LEGACY_MODEL_RESULT'
              ? <LegacyResults detail={detail.data} />
              : <ManualResults item={tailManualHistory(detail.data)} />}
          </div>
        </DetailSection>

        <DetailSection title="观测证据" description="仅展示当前所选节点直接拥有的证据；历史节点证据在时间线中保留归属。">
          <EvidenceList evidence={view.evidence} />
        </DetailSection>

        <DetailSection title="备注">
          <p className="whitespace-pre-wrap break-words text-sm text-text-secondary">
            {view.notes || '无备注'}
          </p>
        </DetailSection>

        {detail.data.observation_kind === 'MANUAL_ARTICLE_SEARCH' && (
          <DetailSection
            className="scroll-mt-4"
            description="服务端按 root→tail 返回完整追加式历史；页面不按时间或 supersedes_id 重排。"
            title="更正历史"
          >
            <div id="correction-history">
              <Timeline items={manualTimeline(detail.data)} />
            </div>
          </DetailSection>
        )}

        <DetailSection title="关联已发布文章">
          <PublicationList detail={detail.data} />
        </DetailSection>
      </div>
    </article>
  );
}

function detailView(detail: GeoObservationDetail) {
  if (detail.observation_kind === 'LEGACY_MODEL_RESULT') {
    const observation = detail.observation;
    return {
      actionTargetId: observation.id,
      actions: observation.available_actions,
      createdAt: observation.created_at,
      current: false,
      evidence: detail.evidence,
      kindLabel: '旧版模型观测',
      notes: observation.notes,
      platform: [observation.model_name, observation.model_version].filter(Boolean).join(' · '),
      primaryTask: observation.primary_task,
      queryText: observation.actual_prompt,
      recorder: observation.recorder,
      selectedId: observation.id,
      selectedLabel: '旧版模型观测',
      testedAt: observation.tested_at,
      topic: detail.query_topic.canonical_question,
      workflowStage: observation.workflow_stage,
    } as const;
  }
  const selected = selectedManualHistory(detail);
  const tail = tailManualHistory(detail);
  const selectedIndex = detail.correction_history.findIndex((item) => item.is_selected);
  const selectedNodeName = selectedIndex <= 0 ? '原记录' : `更正 ${selectedIndex}`;
  return {
    actionTargetId: detail.chain_tail_id,
    actions: tail.observation.available_actions,
    createdAt: selected.observation.created_at,
    current: selected.is_chain_tail,
    evidence: selected.evidence,
    kindLabel: '人工文章搜索',
    notes: selected.observation.notes,
    platform: selected.observation.search_platform,
    primaryTask: tail.observation.primary_task,
    queryText: selected.observation.search_query,
    recorder: selected.observation.recorder,
    selectedId: selected.observation.id,
    selectedLabel: `${selectedNodeName}（${selected.is_chain_tail ? '当前链尾' : '历史节点'}）`,
    testedAt: selected.observation.tested_at,
    topic: selected.query_topic?.canonical_question,
    workflowStage: selected.observation.workflow_stage,
  } as const;
}

function LegacyResults({ detail }: { detail: LegacyGeoObservationDetail }) {
  const observation = detail.observation;
  return (
    <div className="space-y-5">
      <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Metadata label="是否提及" value={formatBoolean(observation.mentioned)} />
        <Metadata label="推荐程度" value={recommendationLabels[observation.recommendation]} />
        <Metadata label="准确度" value={accuracyLabels[observation.accuracy]} />
        <Metadata label="联网搜索" value={formatBoolean(observation.web_search_enabled)} />
      </dl>
      <TextBlock label="回答摘要" value={observation.answer_summary} />
      <div className="space-y-2">
        <h3 className="type-label text-text-primary">引用来源</h3>
        {observation.citations.length ? (
          <ul className="space-y-2">
            {observation.citations.map((citation) => (
              <li className="rounded-lg border border-border-subtle p-3 text-sm" key={`${citation.url}-${citation.source_type}`}>
                <a className="break-all text-link hover:underline" href={citation.url} rel="noreferrer" target="_blank">
                  {citation.url}
                </a>
                <p className="mt-1 text-xs text-text-muted">{citationSourceTypeLabels[citation.source_type]}</p>
              </li>
            ))}
          </ul>
        ) : <EmptyValue label="无引用来源" />}
      </div>
    </div>
  );
}

function ManualResults({ item }: { item: ManualHistoryItem }) {
  return (
    <div className="space-y-3">
      {item.observation.article_results.map((result) => (
        <article className="min-w-0 rounded-lg border border-border-subtle p-3" key={result.published_article_id}>
          <div className="flex min-w-0 flex-col gap-1 sm:flex-row sm:items-start sm:justify-between">
            <div className="min-w-0">
              <h3 className="break-words font-medium text-text-primary">{result.title}</h3>
              <p className="text-sm text-text-muted">{result.platform_name}</p>
            </div>
            <a className="shrink-0 text-sm text-link hover:underline" href={result.final_url} rel="noreferrer" target="_blank">
              打开成果
            </a>
          </div>
          <dl className="mt-3 grid gap-2 sm:grid-cols-3">
            <Metadata label="是否发现" value={formatBoolean(result.discovered)} />
            <Metadata label="是否提及" value={formatBoolean(result.mentioned)} />
            <Metadata label="准确度" value={formatAccuracy(result.accuracy)} />
          </dl>
        </article>
      ))}
    </div>
  );
}

function manualTimeline(detail: ManualGeoObservationDetail): TimelineItem[] {
  return detail.correction_history.map((item, index) => ({
    id: item.observation.id,
    title: index === 0 ? '原记录' : `更正 ${index}`,
    description: item.observation.search_query,
    meta: (
      <div className="flex flex-wrap justify-end gap-1">
        {item.is_selected && <Badge variant="info">当前查看</Badge>}
        {item.is_chain_tail
          ? <Badge variant="success">当前链尾</Badge>
          : <Badge variant="secondary">{index === 0 ? '历史原记录' : '历史更正'}</Badge>}
      </div>
    ),
    content: <HistoryNode item={item} />,
  }));
}

function HistoryNode({ item }: { item: ManualHistoryItem }) {
  const observation = item.observation;
  return (
    <div className="space-y-4 rounded-lg border border-border-subtle bg-muted/30 p-3">
      <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Metadata label="问题主题" value={item.query_topic?.canonical_question ?? '历史未记录'} />
        <Metadata label="GEO 平台" value={observation.search_platform} />
        <Metadata label="观测时间" value={<Time value={observation.tested_at} />} />
        <Metadata label="创建时间" value={<Time value={observation.created_at} />} />
        <Metadata label="记录人" value={observation.recorder.display_name} />
        <Metadata label="流程阶段" value={workflowStageLabels[observation.workflow_stage]} />
        <Metadata label="当前主要任务" value={primaryTaskLabels[observation.primary_task]} />
        <Metadata label="观测记录 ID" value={observation.id} mono />
      </dl>
      <ManualResults item={item} />
      <EvidenceList evidence={item.evidence} />
      <TextBlock label="备注" value={observation.notes || '无备注'} />
    </div>
  );
}

function PublicationList({ detail }: { detail: GeoObservationDetail }) {
  const publications = detail.observation_kind === 'LEGACY_MODEL_RESULT'
    ? detail.published_articles.map((item) => ({
        id: item.id,
        title: item.title,
        platform: item.platform_name,
        url: item.final_url,
      }))
    : selectedManualHistory(detail).observation.article_results.map((item) => ({
        id: item.published_article_id,
        title: item.title,
        platform: item.platform_name,
        url: item.final_url,
      }));
  if (!publications.length) return <EmptyValue label="无关联已发布文章" />;
  return (
    <ul className="grid gap-3 md:grid-cols-2">
      {publications.map((item) => (
        <li className="min-w-0 rounded-lg border border-border-subtle p-3" key={item.id}>
          <AppLink className="break-words font-medium text-link hover:underline" href={`/publishing/articles/${item.id}`}>
            {item.title}
          </AppLink>
          <p className="mt-1 text-sm text-text-muted">{item.platform}</p>
          <a className="mt-2 inline-block break-all text-sm text-link hover:underline" href={item.url} rel="noreferrer" target="_blank">
            {item.url}
          </a>
        </li>
      ))}
    </ul>
  );
}

function EvidenceList({ evidence }: { evidence: ManualHistoryItem['evidence'] }) {
  if (!evidence.length) return <EmptyValue label="无证据文件" />;
  return (
    <ul className="grid gap-2 md:grid-cols-2">
      {evidence.map((item) => (
        <li className="min-w-0 rounded-lg border border-border-subtle p-3 text-sm" key={item.file.id}>
          <a className="break-all font-medium text-link hover:underline" href={item.download.url} rel="noreferrer" target="_blank">
            {item.file.original_filename}
          </a>
          <p className="mt-1 text-xs text-text-muted">
            {item.file.content_type} · {formatFileSize(item.file.size)}
          </p>
        </li>
      ))}
    </ul>
  );
}

function DetailFailure({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  const status = error instanceof GeoRequestError ? error.status : undefined;
  const [title, description] = status === 404
    ? ['未找到历史观测记录', '该记录不存在，或其完整更正链已被删除。']
    : status === 403
      ? ['无法访问历史观测记录', '当前会话没有读取该记录的权限。']
      : status === 409
        ? ['历史观测记录暂不可读取', '服务端发现更正链或关联上下文不完整，请重试或联系管理员。']
        : ['历史观测记录加载失败', errorMessage(error)];
  return (
    <section className="space-y-3 rounded-xl border border-border-subtle bg-surface-panel p-4" role="alert">
      <h1 className="type-page-title">{title}</h1>
      <p className="text-text-secondary">{description}</p>
      <p className="break-words text-sm text-text-muted">{errorMessage(error)}</p>
      <div className="flex flex-wrap gap-2">
        <AppLink className="rounded-md border border-border-default px-3 py-2 text-sm font-medium" href="/geo/observations?page=1&pageSize=20">
          返回观测列表
        </AppLink>
        <Button onClick={onRetry} type="button" variant="outline">重试</Button>
      </div>
    </section>
  );
}

function DetailSkeleton({ observationId }: { observationId: string }) {
  return (
    <article aria-busy="true" className="min-w-0 space-y-4">
      <header className="space-y-2">
        <p className="type-label text-text-muted">GEO 历史观测详情</p>
        <h1 className="type-page-title">正在加载观测详情</h1>
        <p className="break-all font-mono text-sm text-text-secondary">{observationId}</p>
      </header>
      <div className="overflow-hidden rounded-xl border border-border-subtle bg-surface-panel">
        {['摘要', '观测记录', '结果事实', '观测证据', '备注', '关联已发布文章'].map((title) => (
          <DetailSection key={title} title={title}>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <Skeleton className="h-14" />
              <Skeleton className="h-14" />
            </div>
          </DetailSection>
        ))}
      </div>
    </article>
  );
}

function Metadata({ label, mono, value }: { label: string; mono?: boolean; value: ReactNode }) {
  return (
    <div className="min-w-0 rounded-lg bg-muted/30 p-3">
      <dt className="type-label text-text-muted">{label}</dt>
      <dd className={`mt-1 break-words text-sm text-text-primary${mono ? ' font-mono' : ''}`}>
        {value}
      </dd>
    </div>
  );
}

function TextBlock({ label, value }: { label: string; value: string }) {
  return (
    <div className="space-y-1">
      <h3 className="type-label text-text-primary">{label}</h3>
      <p className="whitespace-pre-wrap break-words text-sm text-text-secondary">{value}</p>
    </div>
  );
}

function InlineError({ message, onRetry, retryLabel = '重试' }: { message: string; onRetry: () => void; retryLabel?: string }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive" role="alert">
      <span>{message}</span>
      <Button onClick={onRetry} size="sm" type="button" variant="outline">{retryLabel}</Button>
    </div>
  );
}

function EmptyValue({ label = '无' }: { label?: string }) {
  return <p className="text-sm text-text-muted">{label}</p>;
}

function Time({ value }: { value: string }) {
  return <time dateTime={value}>{formatObservationTime(value)}</time>;
}

function formatFileSize(bytes: number) {
  return `${new Intl.NumberFormat('zh-CN').format(bytes)} B`;
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

export { GeoObservationDetailPage };
export type { GeoObservationDetailPageProps };
