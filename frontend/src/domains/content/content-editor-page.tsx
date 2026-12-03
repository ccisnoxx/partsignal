import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { FormProvider, useForm, useWatch } from 'react-hook-form';

import {
  capturePrincipalContinuation,
  type PrincipalContinuation,
} from '@/app/auth/principal-epoch';
import { MarkdownEditor, MarkdownPreview } from '@/design-system/editor/markdown-editor';
import { InlineBanner } from '@/design-system/feedback/inline-banner';
import { DirtyGuard } from '@/design-system/forms/dirty-guard';
import { FormField } from '@/design-system/forms/form-field';
import { ErrorSummary, type ErrorSummaryItem } from '@/design-system/forms/form-layout';
import {
  fingerprintDraftSnapshot,
  hasDraftDivergedFromSnapshot,
  rebaseFormAfterSave,
} from '@/design-system/forms/submitted-snapshot';
import { Badge } from '@/design-system/primitives/badge';
import { Button } from '@/design-system/primitives/button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/design-system/primitives/dialog';
import { Input } from '@/design-system/primitives/input';
import { Skeleton } from '@/design-system/primitives/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/design-system/primitives/tabs';
import { StickyActionBar, type StickyAction } from '@/design-system/workspace/sticky-action-bar';
import { WorkspaceShell } from '@/design-system/workspace/workspace-shell';
import {
  contentTaskPrimaryTaskLabels,
  contentTaskStatusLabels,
  factStatusLabels,
  formatDataClassificationLabel,
  generationJobTypeLabels,
  generationStatusLabels,
  geoOptimizationRuleLabels,
  lookupStatusLabel,
  pageEyebrows,
  productStatusLabels,
  publishedIssueKindLabels,
  qualityIssueSeverityLabels,
} from '@/shared/ui-copy';
import { ContentBriefPanel } from './content-brief-panel';
import { ContentDuplicationDialogButton } from './content-duplication-dialog';
import {
  abandonContentVersion,
  ContentRequestError,
  contentEditorContextErrorKind,
  contentEditorContextQueryOptions,
  contentKeys,
  createContentRevision,
  createManualContentVersion,
  deleteContentDraft,
  submitContentVersion,
  updateContentDraft,
} from './content.api';
import { ContentAiProduction } from './content-ai-production';
import {
  contentDraftFormSchema,
  contentEditorFormSchema,
  editorActionKeys,
  editorFormValues,
  editorMode,
  mapContentEditorError,
  toContentCommand,
  toContentDraftUpdate,
  toContentRevisionCreate,
  type ContentEditorContext,
  type ContentEditorBlockerKind,
  type ContentEditorField,
  type ContentEditorFormValues,
  type EditorFormMode,
  type EditorMutationAction,
} from './content-editor.model';

type ContentEditorPageProps = {
  csrfToken: string | null;
  taskId: string;
};

type ContentEditorConflict = {
  blockerKind: ContentEditorBlockerKind | 'context-changed';
  code?: string;
  message: string;
  requestId?: string;
};

const fieldIds: Record<ContentEditorField, string> = {
  title: 'content-editor-title-input',
  summary: 'content-editor-summary',
  body_markdown: 'content-editor-body',
  tags_text: 'content-editor-tags',
  change_summary: 'content-editor-change-summary',
};

const textareaClass = 'min-h-24 w-full resize-y rounded-lg border border-input bg-transparent px-3 py-2 text-sm text-text-primary outline-none focus-visible:border-ring focus-visible:ring-[length:var(--focus-ring-width)] focus-visible:ring-ring/50 read-only:bg-muted read-only:text-text-secondary disabled:cursor-not-allowed disabled:bg-muted';

function ContentEditorPage({ csrfToken, taskId }: ContentEditorPageProps) {
  const queryClient = useQueryClient();
  const [conflict, setConflict] = useState<ContentEditorConflict>();
  const query = contentEditorContextQueryOptions(taskId);
  const context = useQuery({
    ...query,
    enabled: !conflict,
    refetchOnWindowFocus: conflict ? false : query.refetchOnWindowFocus,
  });

  function enterConflict(next: ContentEditorConflict) {
    setConflict(next);
    void queryClient.cancelQueries({
      exact: true,
      queryKey: contentKeys.editorContext(taskId),
    });
  }

  async function reloadContext() {
    const result = await context.refetch();
    if (result.isError || !result.data) {
      throw result.error ?? new Error('重新加载内容编辑器失败');
    }
    return result.data;
  }

  if (!context.data && context.isPending) return <ContentEditorSkeleton taskId={taskId} />;
  if (!context.data && context.error) {
    return <ContentEditorFailure error={context.error} onRetry={() => void context.refetch()} />;
  }
  if (!context.data) return <ContentEditorSkeleton taskId={taskId} />;
  return (
    <div className="space-y-4">
      {context.error && !conflict && (
        <ContentEditorRefreshFailure
          error={context.error}
          onRetry={() => void context.refetch()}
        />
      )}
      <ContentEditorWorkspace
        conflict={conflict}
        context={context.data}
        csrfToken={csrfToken}
        key={taskId}
        onClearConflict={() => setConflict(undefined)}
        onConflict={enterConflict}
        onReload={reloadContext}
        refreshError={context.error}
        reloading={context.isFetching}
        taskId={taskId}
      />
    </div>
  );
}

function ContentEditorWorkspace({
  conflict: serverConflict,
  context: incomingContext,
  csrfToken,
  onClearConflict,
  onConflict,
  onReload,
  refreshError,
  reloading,
  taskId,
}: ContentEditorPageProps & {
  conflict?: ContentEditorConflict;
  context: ContentEditorContext;
  onClearConflict: () => void;
  onConflict: (conflict: ContentEditorConflict) => void;
  onReload: () => Promise<ContentEditorContext>;
  refreshError: unknown;
  reloading: boolean;
}) {
  const queryClient = useQueryClient();
  // 编辑快照与 Query 最新值分离，后台 pointer 变化不能卸载本地表单。
  // refetch Promise 可能先于 Query 通知完成；observed 防止旧 props 回退刚采用的结果。
  const [snapshot, setSnapshot] = useState({ context: incomingContext, observed: incomingContext });
  const sameContext = editorContextIdentity(snapshot.context) === editorContextIdentity(incomingContext);
  const contextChanged = incomingContext !== snapshot.observed && !sameContext;
  const context = sameContext ? incomingContext : snapshot.context;
  const initialMode = editorMode(context);
  const [mode, setMode] = useState<EditorFormMode>(initialMode);
  const [baseRevision, setBaseRevision] = useState(context.current_content?.revision ?? 0);
  const [requestId, setRequestId] = useState<string>();
  const [announcement, setAnnouncement] = useState('');
  const [saved, setSaved] = useState(false);
  const [continuationNotice, setContinuationNotice] = useState<string | null>(null);
  const [refreshingCommand, setRefreshingCommand] = useState(false);
  const [submitOpen, setSubmitOpen] = useState(false);
  const [submitTrigger, setSubmitTrigger] = useState<HTMLElement | null>(null);
  const [documentView, setDocumentView] = useState<'document' | 'diff'>('document');
  const headingRef = useRef<HTMLHeadingElement>(null);
  const form = useForm<ContentEditorFormValues>({
    defaultValues: editorFormValues(context.current_content),
    resolver: zodResolver(mode === 'edit' ? contentDraftFormSchema : contentEditorFormSchema),
  });
  const current = context.current_content;
  const isDirty = form.formState.isDirty;
  const bodyValue = useWatch({ control: form.control, name: 'body_markdown' });
  const pendingLabel = '处理中…';
  const createManual = useMutation({
    mutationFn: (values: ContentEditorFormValues) => createManualContentVersion(
      taskId,
      toContentRevisionCreate(values),
      csrfToken,
    ),
  });
  const createRevision = useMutation({
    mutationFn: (values: ContentEditorFormValues) => {
      if (!current) throw new Error('当前没有可修订的内容版本');
      return createContentRevision(current.id, toContentRevisionCreate(values), csrfToken);
    },
  });
  const save = useMutation({
    mutationFn: (values: ContentEditorFormValues) => {
      if (!current) throw new Error('当前没有可保存的内容版本');
      return updateContentDraft(
        current.id,
        toContentDraftUpdate(values, baseRevision),
        csrfToken,
      );
    },
  });
  const submit = useMutation({
    mutationFn: ({ comment, acknowledgeWarnings }: { comment: string; acknowledgeWarnings: boolean }) => {
      if (!current) throw new Error('当前没有可提交的内容版本');
      return submitContentVersion(
        current.id,
        {
          ...toContentCommand(baseRevision, comment),
          acknowledge_warnings: acknowledgeWarnings,
        },
        csrfToken,
      );
    },
  });
  const remove = useMutation({
    mutationFn: async () => {
      if (!current) throw new Error('当前没有可删除的内容版本');
      await deleteContentDraft(current.id, baseRevision, csrfToken);
    },
  });
  const abandon = useMutation({
    mutationFn: () => {
      if (!current) throw new Error('当前没有可放弃的内容版本');
      return abandonContentVersion(current.id, toContentCommand(baseRevision), csrfToken);
    },
  });
  const pending = refreshingCommand || createManual.isPending
    || createRevision.isPending
    || save.isPending
    || submit.isPending
    || remove.isPending
    || abandon.isPending;

  const preserveWorkspace = isDirty || mode === 'revision' || submitOpen || pending;
  const conflict = serverConflict ?? (contextChanged && preserveWorkspace ? {
    blockerKind: 'context-changed' as const,
    message: '服务端内容或可用操作已变化，本地输入已保留。请重新加载最新版本后继续。',
  } : undefined);

  const adoptContext = useCallback((
    canonical: ContentEditorContext,
    options?: {
      submittedFingerprint?: string;
      submittedChangeSummary?: string;
    },
  ): { preservedLocalEdits: boolean } => {
    const nextMode = editorMode(canonical);
    const nextCanonicalValues = editorFormValues(canonical.current_content);
    setSnapshot({ context: canonical, observed: incomingContext });
    setBaseRevision(canonical.current_content?.revision ?? 0);
    setMode(nextMode);
    setRequestId(undefined);

    if (options?.submittedFingerprint) {
      const diverged = hasDraftDivergedFromSnapshot(
        form.getValues(),
        options.submittedFingerprint,
      );
      if (diverged) {
        if (
          options.submittedChangeSummary !== undefined
          && nextMode === 'edit'
          && form.getValues('change_summary') === options.submittedChangeSummary
        ) {
          form.setValue('change_summary', '', { shouldDirty: false });
        }
        return rebaseFormAfterSave(form, nextCanonicalValues, options.submittedFingerprint);
      }
    }

    form.reset(nextCanonicalValues);
    return { preservedLocalEdits: false };
  }, [form, incomingContext]);

  useEffect(() => {
    if (serverConflict || !contextChanged) return;
    if (preserveWorkspace) {
      onConflict({
        blockerKind: 'context-changed',
        message: '服务端内容或可用操作已变化，本地输入已保留。请重新加载最新版本后继续。',
      });
      return;
    }
    // 仅在没有编辑现场时自动接收背景更新。
    // eslint-disable-next-line react-hooks/set-state-in-effect
    adoptContext(incomingContext);
    setSaved(false);
  }, [serverConflict, contextChanged, preserveWorkspace, adoptContext, incomingContext, onConflict]);

  async function refreshRelated(
    continuation: PrincipalContinuation,
    options?: {
      submittedFingerprint?: string;
      submittedChangeSummary?: string;
    },
  ): Promise<{ canonical: ContentEditorContext; preservedLocalEdits: boolean } | undefined> {
    if (!continuation.isCurrent()) return undefined;
    setRefreshingCommand(true);
    try {
      const canonical = await onReload();
      if (!continuation.isCurrent()) return undefined;
      const result = adoptContext(canonical, options);
      onClearConflict();
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: contentKeys.details(), refetchType: 'none' }),
        queryClient.invalidateQueries({ queryKey: contentKeys.lists(), refetchType: 'none' }),
      ]);
      return { canonical, preservedLocalEdits: result.preservedLocalEdits };
    } catch (error) {
      if (!continuation.isCurrent()) return undefined;
      onConflict({
        blockerKind: 'context-changed',
        message: '操作已完成，但未能读取最新内容。请重新加载最新版本后继续。',
      });
      throw error;
    } finally {
      if (continuation.isCurrent()) setRefreshingCommand(false);
    }
  }

  function resetErrors() {
    form.clearErrors();
    onClearConflict();
    setRequestId(undefined);
    setSaved(false);
    setContinuationNotice(null);
  }

  function applyMappedMutationError(mapped: ReturnType<typeof mapContentEditorError>) {
    if (mapped.blockerKind && mapped.code) {
      setRequestId(undefined);
      onConflict({
        blockerKind: mapped.blockerKind,
        code: mapped.code,
        message: mapped.formMessage ?? (
          mapped.blockerKind === 'content-review-pending'
            ? '该任务已有待审核内容版本'
            : '服务端已有更新，请显式重新加载。'
        ),
        requestId: mapped.requestId,
      });
      return;
    }
    for (const [field, message] of Object.entries(mapped.fields)) {
      form.setError(field as ContentEditorField, { type: 'server', message });
    }
    if (mapped.formMessage) {
      form.setError('root.server', { type: 'server', message: mapped.formMessage });
    }
    setRequestId(mapped.requestId);
  }

  function applyMutationError(error: unknown) {
    applyMappedMutationError(mapContentEditorError(error));
  }

  async function createVersion(values: ContentEditorFormValues) {
    if (conflict || pending) return;
    resetErrors();
    const continuation = capturePrincipalContinuation(queryClient);
    const submittedRaw = form.getValues();
    const submittedFingerprint = fingerprintDraftSnapshot(submittedRaw);
    try {
      const version = mode === 'manual'
        ? await createManual.mutateAsync(values)
        : await createRevision.mutateAsync(values);
      if (!continuation.isCurrent()) return;
      setBaseRevision(version.revision);
      const refreshed = await refreshRelated(continuation, {
        submittedFingerprint,
        submittedChangeSummary: submittedRaw.change_summary,
      });
      if (!continuation.isCurrent()) return;
      if (refreshed?.preservedLocalEdits) {
        const nextRev = refreshed.canonical.current_content?.revision ?? version.revision;
        const notice = `上一版已保存（v${version.version}，Revision ${nextRev}），当前仍有未保存的新修改，可继续编辑或再次保存。`;
        setContinuationNotice(notice);
        setAnnouncement(notice);
        return;
      }
      setContinuationNotice(null);
      setAnnouncement(`内容版本 v${version.version} 已创建`);
    } catch (error) {
      if (!continuation.isCurrent()) return;
      applyMutationError(error);
    }
  }

  async function saveDraft(values: ContentEditorFormValues) {
    if (conflict || pending) return;
    resetErrors();
    const continuation = capturePrincipalContinuation(queryClient);
    const submittedFingerprint = fingerprintDraftSnapshot(form.getValues());
    try {
      const canonical = await save.mutateAsync(values);
      if (!continuation.isCurrent()) return;
      setBaseRevision(canonical.revision);
      const refreshed = await refreshRelated(continuation, { submittedFingerprint });
      if (!continuation.isCurrent()) return;
      if (refreshed?.preservedLocalEdits) {
        const nextRev = refreshed.canonical.current_content?.revision ?? canonical.revision;
        const notice = `上一版已保存（Revision ${nextRev}），当前仍有未保存的新修改，可继续编辑或再次保存。`;
        setSaved(false);
        setContinuationNotice(notice);
        setAnnouncement(notice);
        return;
      }
      setContinuationNotice(null);
      setAnnouncement(`内容草稿已保存，Revision ${canonical.revision}`);
      setSaved(true);
    } catch (error) {
      if (!continuation.isCurrent()) return;
      applyMutationError(error);
    }
  }

  async function submitReview(comment: string, acknowledgeWarnings: boolean) {
    if (conflict || pending) return;
    const continuation = capturePrincipalContinuation(queryClient);
    try {
      const canonical = await submit.mutateAsync({ comment, acknowledgeWarnings });
      if (!continuation.isCurrent()) return;
      setSubmitOpen(false);
      setAnnouncement(`内容版本 v${canonical.version} 已提交审核`);
      await refreshRelated(continuation);
    } catch (error) {
      if (!continuation.isCurrent()) return;
      const mapped = mapContentEditorError(error);
      if (!mapped.blockerKind) throw error;
      applyMappedMutationError(mapped);
    }
  }

  async function runDestructive(action: 'DELETE' | 'ABANDON') {
    if (conflict || pending) return;
    resetErrors();
    const continuation = capturePrincipalContinuation(queryClient);
    try {
      if (action === 'DELETE') await remove.mutateAsync();
      else await abandon.mutateAsync();
      if (!continuation.isCurrent()) return;
      setAnnouncement(action === 'DELETE' ? '内容草稿已删除' : '内容版本已放弃');
      await refreshRelated(continuation);
    } catch (error) {
      if (!continuation.isCurrent()) return;
      applyMutationError(error);
    }
  }

  async function reloadCanonical() {
    let canonical: ContentEditorContext;
    try {
      canonical = await onReload();
    } catch {
      setAnnouncement('重新加载失败，当前冲突与本地输入保持不变');
      return;
    }
    adoptContext(canonical);
    setSubmitOpen(false);
    setRequestId(undefined);
    setSaved(false);
    setContinuationNotice(null);
    setAnnouncement(`已重新加载 Revision ${canonical.current_content?.revision ?? 0}`);
    onClearConflict();
  }

  useEffect(() => {
    function saveShortcut(event: KeyboardEvent) {
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 's') return;
      if (
        conflict
        || mode !== 'edit'
        || !isDirty
        || pending
        || !current?.available_actions.includes('SAVE')
      ) {
        return;
      }
      event.preventDefault();
      void form.handleSubmit(saveDraft)();
    }
    document.addEventListener('keydown', saveShortcut);
    return () => document.removeEventListener('keydown', saveShortcut);
  });

  function openSubmitDialog() {
    setSubmitTrigger(document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null);
    setSubmitOpen(true);
  }

  const summaryErrors = editorSummaryErrors(form.formState.errors, requestId, mode, conflict);
  const readOnly = mode === 'readonly';
  const actions = resolveStickyActions(
    editorActionKeys(context, mode),
    {
      dirty: isDirty,
      conflicted: Boolean(conflict),
      mode,
      pending,
      pendingLabel,
      onCreate: () => void form.handleSubmit(createVersion)(),
      onDelete: () => void runDestructive('DELETE'),
      onAbandon: () => void runDestructive('ABANDON'),
      onSave: () => void form.handleSubmit(saveDraft)(),
      onStartRevision: () => {
        setMode('revision');
        form.reset(editorFormValues(current));
        setDocumentView('document');
      },
      onSubmit: openSubmitDialog,
    },
  );
  const saveStatus = pending
    ? pendingLabel
    : isDirty
      ? '有未保存修改'
      : saved
        ? `已保存 · Revision ${baseRevision}`
        : readOnly
          ? `只读 · Revision ${baseRevision}`
          : `Revision ${baseRevision}`;

  return (
    <article className="min-w-0 space-y-4 pb-8" aria-labelledby="content-editor-title">
      <header className="flex min-w-0 flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <p className="type-eyebrow">{pageEyebrows.contentEditor}</p>
            {readOnly && <Badge variant="secondary">只读</Badge>}
            {mode === 'revision' && <Badge variant="warning">新人工修订</Badge>}
            {mode === 'manual' && <Badge variant="info">人工首稿</Badge>}
          </div>
          <h1
            className="break-all font-mono type-page-title"
            id="content-editor-title"
            ref={headingRef}
            tabIndex={-1}
          >
            {context.task.identifier}
          </h1>
          <p className="break-words text-[13px] text-text-secondary">
            {context.product.brand} · {context.product.part_number} · {context.platform.name}
          </p>
        </div>
        <Link className="text-sm font-medium text-primary underline underline-offset-2" params={{ taskId }} to="/content/tasks/$taskId">
          返回任务详情
        </Link>
      </header>

      <ContentAiProduction blocked={Boolean(conflict) || pending} context={context} csrfToken={csrfToken} taskId={taskId} />

      <FormProvider {...form}>
        <form noValidate onSubmit={(event) => event.preventDefault()}>
          <ErrorSummary className="mb-4" errors={summaryErrors} />
          {continuationNotice && (
            <InlineBanner className="mb-4" role="status" tone="info">
              {continuationNotice}
            </InlineBanner>
          )}
          <WorkspaceShell
            ariaLabel="Content Editor 工作区"
            context={{ label: '上下文', content: <EditorContextPanel context={context} /> }}
            main={{
              label: '内容文档',
              content: (
                <ContentDocumentForm
                  bodyValue={bodyValue}
                  conflict={conflict}
                  documentView={documentView}
                  mode={mode}
                  onDocumentViewChange={setDocumentView}
                  onReload={() => void reloadCanonical()}
                  refreshError={refreshError}
                  reloading={reloading || pending}
                  revision={baseRevision}
                  serverDiff={<ContentDiffView context={context} />}
                />
              ),
            }}
            reference={{
              label: '参考',
              content: <EditorReferencePanel context={context} csrfToken={csrfToken} />,
            }}
          />
          <StickyActionBar actions={actions} status={<span aria-live="polite">{saveStatus}</span>} />
        </form>
      </FormProvider>

      <p aria-atomic="true" aria-live="polite" className="sr-only">{announcement}</p>
      <DirtyGuard when={isDirty && !readOnly} />
      {submitOpen && current && (
        <SubmitContentDialog
          conflict={conflict}
          finalFocus={() => {
            const trigger = submitTrigger;
            if (
              trigger?.isConnected
              && !trigger.matches(':disabled, [aria-disabled="true"]')
            ) {
              return trigger;
            }
            return headingRef.current;
          }}
          onClose={() => setSubmitOpen(false)}
          onReload={() => void reloadCanonical()}
          onSubmit={submitReview}
          refreshError={refreshError}
          reloading={reloading || pending}
          submitting={submit.isPending}
          warnings={current.quality_issues.filter((issue) => issue.severity === 'WARNING')}
        />
      )}
    </article>
  );
}

function ContentDocumentForm({
  bodyValue,
  conflict,
  documentView,
  mode,
  onDocumentViewChange,
  onReload,
  refreshError,
  reloading,
  revision,
  serverDiff,
}: {
  bodyValue: string;
  conflict?: ContentEditorConflict;
  documentView: 'document' | 'diff';
  mode: EditorFormMode;
  onDocumentViewChange: (value: 'document' | 'diff') => void;
  onReload: () => void;
  refreshError: unknown;
  reloading: boolean;
  revision: number;
  serverDiff: ReactNode;
}) {
  const readOnly = mode === 'readonly';
  return (
    <div className="space-y-4 p-4">
      {conflict && (
        <ContentEditorConflictNotice
          conflict={conflict}
          id="content-editor-conflict"
          onReload={onReload}
          refreshError={refreshError}
          reloading={reloading}
        />
      )}
      <Tabs onValueChange={(value) => {
        if (value === 'document' || value === 'diff') onDocumentViewChange(value);
      }} value={documentView}>
        <TabsList aria-label="文档视图" variant="line">
          <TabsTrigger value="document">文档</TabsTrigger>
          <TabsTrigger value="diff">Diff</TabsTrigger>
        </TabsList>
        <TabsContent className="space-y-4 pt-3" value="document">
          <div className="grid gap-4 lg:grid-cols-2">
            <FormField<ContentEditorFormValues, 'title'>
              id={fieldIds.title}
              label="标题"
              name="title"
              required
              render={(field) => (
                <Input {...field.field} aria-describedby={field['aria-describedby']} aria-invalid={field['aria-invalid']} id={field.inputId} readOnly={readOnly} />
              )}
            />
            <FormField<ContentEditorFormValues, 'tags_text'>
              description="每行一个标签；逗号会保留在标签内容中。"
              id={fieldIds.tags_text}
              label="标签"
              name="tags_text"
              required
              render={(field) => (
                <textarea {...field.field} aria-describedby={field['aria-describedby']} aria-invalid={field['aria-invalid']} className={textareaClass} id={field.inputId} readOnly={readOnly} rows={3} />
              )}
            />
          </div>
          <FormField<ContentEditorFormValues, 'summary'>
            id={fieldIds.summary}
            label="摘要"
            name="summary"
            required
            render={(field) => (
              <textarea {...field.field} aria-describedby={field['aria-describedby']} aria-invalid={field['aria-invalid']} className={textareaClass} id={field.inputId} readOnly={readOnly} />
            )}
          />
          {(mode === 'manual' || mode === 'revision') && (
            <FormField<ContentEditorFormValues, 'change_summary'>
              description="只写入新版本；原地保存不会发送此字段。"
              id={fieldIds.change_summary}
              label="变更说明"
              name="change_summary"
              required
              render={(field) => (
                <textarea {...field.field} aria-describedby={field['aria-describedby']} aria-invalid={field['aria-invalid']} className={textareaClass} id={field.inputId} />
              )}
            />
          )}
          <FormField<ContentEditorFormValues, 'body_markdown'>
            id={fieldIds.body_markdown}
            label="Markdown 正文"
            name="body_markdown"
            required
            render={(field) => (
              readOnly ? (
                <MarkdownEditor ariaLabel="内容 Markdown" readOnly revision={revision} value={field.field.value} />
              ) : (
                <MarkdownEditor
                  aria-describedby={field['aria-describedby']}
                  aria-invalid={field['aria-invalid']}
                  ariaLabel="内容 Markdown"
                  dirty={field.fieldState.isDirty}
                  id={field.inputId}
                  onChange={field.field.onChange}
                  revision={revision}
                  value={field.field.value}
                />
              )
            )}
          />
        </TabsContent>
        <TabsContent className="pt-3" value="diff">{serverDiff}</TabsContent>
      </Tabs>
      <span className="sr-only">当前正文 {bodyValue.length} 字符</span>
    </div>
  );
}

function EditorContextPanel({ context }: { context: ContentEditorContext }) {
  return (
    <div className="space-y-5 p-4 text-sm">
      <PanelSection title="产品">
        <p className="font-medium">{context.product.brand} · {context.product.part_number}</p>
        <p className="text-text-muted">
          {context.product.category} · {lookupStatusLabel(productStatusLabels, context.product.status)}
        </p>
      </PanelSection>
      <PanelSection title="平台">
        <p>{context.platform.name}</p>
        {context.platform.website_url && <p className="break-all text-text-muted">{context.platform.website_url}</p>}
      </PanelSection>
      <PanelSection title="锁定事实版本">
        <p>
          v{context.locked_fact_version.version} · {lookupStatusLabel(factStatusLabels, context.locked_fact_version.status)}
        </p>
        <p className="text-text-muted">
          分级：{formatDataClassificationLabel(context.locked_fact_version.classification)}
        </p>
      </PanelSection>
      <PanelSection title="任务状态">
        <p>{lookupStatusLabel(contentTaskStatusLabels, context.task.workflow_stage)}</p>
        <p className="text-xs text-text-muted">
          {lookupStatusLabel(contentTaskPrimaryTaskLabels, context.task.primary_task)}
        </p>
      </PanelSection>
      {(context.brief || context.campaign) && (
        <PanelSection title="内容活动与简报">
          <ContentBriefPanel brief={context.brief} campaign={context.campaign} compact />
        </PanelSection>
      )}
      {context.source && (
        <PanelSection title="任务来源">
          <p>{context.source.query_topic?.canonical_question ?? '未关联问题主题'}</p>
          {context.source.geo_optimization && (
            <p className="text-text-muted">
              {lookupStatusLabel(geoOptimizationRuleLabels, context.source.geo_optimization.rule_code)}
            </p>
          )}
          {context.source.published_content_issue && (
            <p className="text-text-muted">
              {lookupStatusLabel(publishedIssueKindLabels, context.source.published_content_issue.kind)}
            </p>
          )}
        </PanelSection>
      )}
    </div>
  );
}

function EditorReferencePanel({
  context,
  csrfToken,
}: {
  context: ContentEditorContext;
  csrfToken: string | null;
}) {
  const content = context.current_content;
  return (
    <div className="space-y-5 p-4 text-sm">
      <PanelSection title="锁定事实正文">
        <MarkdownPreview className="max-h-72 min-h-32 p-0" value={context.locked_fact_version.body_markdown} />
      </PanelSection>
      <PanelSection title="质量检查项">
        {content && (
          <div className="mb-2">
            <ContentDuplicationDialogButton
              contentVersionId={content.id}
              csrfToken={csrfToken}
              currentContentHash={content.content_hash}
            />
          </div>
        )}
        {content?.quality_issues.length ? (
          <ul className="space-y-2">
            {content.quality_issues.map((issue) => (
              <li className="rounded-lg border border-border-subtle p-2" key={`${issue.code}-${issue.message}`}>
                <Badge
                  variant={
                    issue.severity === 'BLOCKING'
                      ? 'destructive'
                      : issue.severity === 'WARNING'
                        ? 'warning'
                        : 'secondary'
                  }
                >
                  {lookupStatusLabel(qualityIssueSeverityLabels, issue.severity)}
                </Badge>
                <p className="mt-1">{issue.message}</p>
              </li>
            ))}
          </ul>
        ) : <EmptyValue>暂无质量问题</EmptyValue>}
      </PanelSection>
      <PanelSection title="生成与版本谱系">
        {context.latest_generation ? (
          <p>
            {lookupStatusLabel(generationJobTypeLabels, context.latest_generation.job_type)} · {lookupStatusLabel(generationStatusLabels, context.latest_generation.status)}
          </p>
        ) : <EmptyValue>无生成作业</EmptyValue>}
        {context.current_lineage ? (
          <div className="mt-2 space-y-1 text-text-muted">
            <p>模型：{context.current_lineage.generation.model.display_name ?? context.current_lineage.generation.model.model_id ?? '历史快照未记录'}</p>
            <p>提示词模板：{context.current_lineage.generation.platform_prompt?.name ?? '历史快照未记录'}</p>
            <p>自然化次数：{context.current_lineage.humanizations.length}</p>
          </div>
        ) : null}
      </PanelSection>
      <PanelSection title="服务端差异对比"><ContentDiffView context={context} compact /></PanelSection>
    </div>
  );
}

function ContentDiffView({ compact = false, context }: { compact?: boolean; context: ContentEditorContext }) {
  if (!context.current_content || !context.comparison_content || !context.diff) {
    return <EmptyValue>暂无可比较版本</EmptyValue>;
  }
  return (
    <div className="space-y-2">
      <p className="text-xs text-text-muted">
        v{context.comparison_content.version} → v{context.current_content.version} · 已保存版本差异
      </p>
      <pre className={compact ? 'max-h-64 overflow-auto rounded-lg bg-surface-raised p-2 text-xs' : 'max-h-[36rem] overflow-auto rounded-lg bg-surface-raised p-3 text-xs'}>
        {context.diff.lines.map((line, index) => (
          <span className={line.kind === 'ADD' ? 'text-success' : line.kind === 'DELETE' ? 'text-danger' : 'text-text-secondary'} key={`${line.kind}-${line.old_line}-${line.new_line}-${index}`}>
            {line.kind === 'ADD' ? '+' : line.kind === 'DELETE' ? '-' : ' '}{line.text}{'\n'}
          </span>
        ))}
      </pre>
    </div>
  );
}

function resolveStickyActions(
  keys: EditorMutationAction[],
  options: {
    conflicted: boolean;
    dirty: boolean;
    mode: EditorFormMode;
    pending: boolean;
    pendingLabel: string;
    onCreate: () => void;
    onDelete: () => void;
    onAbandon: () => void;
    onSave: () => void;
    onStartRevision: () => void;
    onSubmit: () => void;
  },
): StickyAction[] {
  const blocked = options.pending || options.conflicted;
  const blockedReason = options.conflicted
    ? '存在待处理的服务端状态，请先重新加载最新版本'
    : '内容请求正在处理';
  return keys.map((key): StickyAction => {
    switch (key) {
      case 'CREATE_MANUAL_VERSION':
        return {
          key,
          label: options.pending ? options.pendingLabel : '创建人工首稿',
          intent: 'primary',
          enabled: !blocked,
          disabledReason: blockedReason,
          onSelect: options.onCreate,
        };
      case 'CREATE_REVISION':
        return {
          key,
          label: options.mode === 'revision' ? (options.pending ? options.pendingLabel : '创建人工修订') : '创建人工修订',
          intent: 'primary',
          enabled: !blocked,
          disabledReason: blockedReason,
          onSelect: options.mode === 'revision' ? options.onCreate : options.onStartRevision,
        };
      case 'SAVE':
        return {
          key,
          label: options.pending ? options.pendingLabel : '保存草稿',
          intent: 'secondary',
          enabled: options.dirty && !blocked,
          disabledReason: blocked
            ? blockedReason
            : '当前没有未保存修改',
          onSelect: options.onSave,
        };
      case 'SUBMIT_REVIEW':
        return {
          key,
          label: options.pending ? options.pendingLabel : '提交审核',
          intent: 'primary',
          enabled: !options.dirty && !blocked,
          disabledReason: blocked ? blockedReason : '请先保存修改',
          onSelect: options.onSubmit,
        };
      case 'DELETE':
        return {
          key,
          label: '删除草稿',
          intent: 'danger',
          enabled: !blocked,
          disabledReason: blockedReason,
          confirmation: {
            title: '删除当前人工草稿？',
            description: '这是符合服务端资格的物理删除。删除后的主线由服务端决定，且无法撤销。',
            confirmLabel: '确认删除草稿',
            intent: 'destructive',
          },
          onSelect: options.onDelete,
        };
      case 'ABANDON':
        return {
          key,
          label: '放弃当前版本',
          intent: 'danger',
          enabled: !blocked,
          disabledReason: blockedReason,
          confirmation: {
            title: '放弃当前内容版本？',
            description: '放弃不会物理删除历史；新的当前主线只采用服务端返回结果。',
            confirmLabel: '确认放弃',
            intent: 'destructive',
          },
          onSelect: options.onAbandon,
        };
      default:
        return assertNever(key);
    }
  });
}

function SubmitContentDialog({
  conflict,
  finalFocus,
  onClose,
  onReload,
  onSubmit,
  refreshError,
  reloading,
  submitting,
  warnings,
}: {
  conflict?: ContentEditorConflict;
  finalFocus: () => HTMLElement | null;
  onClose: () => void;
  onReload: () => void;
  onSubmit: (comment: string, acknowledgeWarnings: boolean) => Promise<void>;
  refreshError: unknown;
  reloading: boolean;
  submitting: boolean;
  warnings: { code: string; message: string }[];
}) {
  const [comment, setComment] = useState('');
  const [ackWarnings, setAckWarnings] = useState(false);
  const [serverWarnings, setServerWarnings] = useState<{ code: string; message: string }[]>([]);
  const [error, setError] = useState<string>();
  const submittingRef = useRef(false);
  const effectiveWarnings = serverWarnings.length > 0 ? serverWarnings : warnings;
  const requiresAck = effectiveWarnings.length > 0;
  async function submit() {
    if (submittingRef.current || submitting) return;
    submittingRef.current = true;
    setError(undefined);
    try {
      await onSubmit(comment, requiresAck ? ackWarnings : false);
    } catch (caught) {
      if (
        caught instanceof ContentRequestError
        && caught.detail?.code === 'QUALITY_WARNINGS_UNACKNOWLEDGED'
      ) {
        const raw = (caught.detail.details as { warnings?: { code: string; message: string }[] } | undefined)?.warnings;
        setServerWarnings(
          raw && raw.length > 0
            ? raw
            : [{ code: 'QUALITY_WARNINGS_UNACKNOWLEDGED', message: caught.message }],
        );
        setAckWarnings(false);
        setError(caught.message);
        return;
      }
      setError(caught instanceof Error ? caught.message : '提交内容审核失败');
    } finally {
      submittingRef.current = false;
    }
  }
  return (
    <Dialog onOpenChange={(open) => { if (!open && !submitting) onClose(); }} open>
      <DialogContent className="sm:max-w-lg" finalFocus={finalFocus} showCloseButton={!submitting}>
        <DialogHeader>
          <DialogTitle>提交内容审核</DialogTitle>
          <DialogDescription>只提交已保存的 canonical revision；提交后当前版本变为只读。</DialogDescription>
        </DialogHeader>
        {conflict && (
          <ContentEditorConflictNotice
            conflict={conflict}
            id="content-submit-conflict"
            onReload={onReload}
            refreshError={refreshError}
            reloading={reloading}
          />
        )}
        {error && <p className="rounded-lg border border-danger/30 bg-danger/5 p-3 text-sm text-danger" role="alert">{error}</p>}
        {requiresAck && (
          <div className="space-y-2 rounded-lg border border-warning/40 bg-warning/10 p-3 text-xs">
            <p className="font-medium text-text-primary">
              当前存在 {effectiveWarnings.length} 条质量警告（WARNING），请核对并确认后提交：
            </p>
            <ul className="list-disc space-y-0.5 pl-4 text-text-secondary">
              {effectiveWarnings.map((item) => (
                <li key={`${item.code}-${item.message}`}>{item.message}</li>
              ))}
            </ul>
            <label className="flex items-center gap-2 pt-1 font-medium text-text-primary" htmlFor="content-submit-ack-warnings">
              <input
                checked={ackWarnings}
                disabled={submitting}
                id="content-submit-ack-warnings"
                onChange={(event) => setAckWarnings(event.target.checked)}
                type="checkbox"
              />
              我已核对全部质量警告，确认提交审核
            </label>
          </div>
        )}
        <label className="space-y-1.5 text-sm" htmlFor="content-submit-comment">
          <span className="type-label block">备注（可选）</span>
          <textarea
            aria-describedby={conflict ? 'content-submit-conflict' : undefined}
            autoFocus
            className={textareaClass}
            disabled={submitting}
            id="content-submit-comment"
            onChange={(event) => setComment(event.target.value)}
            value={comment}
          />
        </label>
        <DialogFooter>
          <DialogClose render={<Button disabled={submitting} variant="outline" />}>取消</DialogClose>
          <Button
            disabled={submitting || Boolean(conflict) || (requiresAck && !ackWarnings)}
            onClick={() => void submit()}
            type="button"
          >
            {submitting ? '提交中…' : '确认提交审核'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function editorSummaryErrors(
  errors: ReturnType<typeof useForm<ContentEditorFormValues>>['formState']['errors'],
  requestId: string | undefined,
  mode: EditorFormMode,
  conflict?: ContentEditorConflict,
): ErrorSummaryItem[] {
  const fields = (Object.keys(fieldIds) as ContentEditorField[]).filter(
    (field) => field !== 'change_summary' || mode === 'manual' || mode === 'revision',
  );
  const items: ErrorSummaryItem[] = fields.flatMap((field) => {
    const message = errors[field]?.message;
    return typeof message === 'string'
      ? [{ id: field, fieldId: fieldIds[field], message }]
      : [];
  });
  const formMessage = errors.root?.server?.message;
  if (formMessage) items.push({ id: 'form', message: String(formMessage) });
  if (conflict) {
    if (conflict.code) items.push({ id: 'conflict-code', message: `错误代码：${conflict.code}` });
    items.push({ id: 'conflict-message', message: conflict.message });
    if (conflict.requestId) {
      items.push({ id: 'conflict-request-id', message: `请求 ID：${conflict.requestId}` });
    }
  }
  if (requestId) items.push({ id: 'request-id', message: `请求 ID：${requestId}` });
  return items;
}

function ContentEditorConflictNotice({
  conflict,
  id,
  onReload,
  refreshError,
  reloading,
}: {
  conflict: ContentEditorConflict;
  id: string;
  onReload: () => void;
  refreshError: unknown;
  reloading: boolean;
}) {
  const reloadFailure = refreshError ? contentEditorRequestFailure(refreshError) : undefined;
  return (
    <section
      aria-atomic="true"
      className="space-y-3 rounded-lg border border-danger/30 bg-danger/5 p-3 text-sm"
      id={id}
      role="alert"
    >
      <div className="space-y-1">
        <p className="font-medium text-danger">
          {conflict.blockerKind === 'content-review-pending'
            ? '提交审核暂不可用'
            : conflict.blockerKind === 'context-changed'
              ? '服务端内容已更新'
              : '检测到 revision 冲突'}
        </p>
        {conflict.code && <p className="font-mono text-xs text-text-secondary">错误代码：{conflict.code}</p>}
        <p className="text-text-secondary">{conflict.message}</p>
        {conflict.requestId && (
          <p className="font-mono text-xs text-text-muted">请求 ID：{conflict.requestId}</p>
        )}
      </div>
      {reloadFailure && (
        <div className="space-y-1 border-t border-danger/20 pt-2">
          <p className="font-medium text-danger">重新加载失败</p>
          {reloadFailure.code && (
            <p className="font-mono text-xs text-text-secondary">错误代码：{reloadFailure.code}</p>
          )}
          <p className="text-text-secondary">{reloadFailure.message}</p>
          {reloadFailure.requestId && (
            <p className="font-mono text-xs text-text-muted">请求 ID：{reloadFailure.requestId}</p>
          )}
        </div>
      )}
      <Button disabled={reloading} onClick={onReload} size="sm" type="button" variant="outline">
        {reloading ? '重新加载中…' : '重新加载最新版本'}
      </Button>
    </section>
  );
}

function ContentEditorRefreshFailure({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  const failure = contentEditorRequestFailure(error);
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-warning/30 bg-warning/10 p-3 text-sm" role="alert">
      <div className="space-y-1">
        <p>后台刷新失败，当前表单和已加载快照保持不变。</p>
        {failure.code && <p className="font-mono text-xs">错误代码：{failure.code}</p>}
        <p className="text-text-secondary">{failure.message}</p>
        {failure.requestId && <p className="font-mono text-xs text-text-muted">请求 ID：{failure.requestId}</p>}
      </div>
      <Button onClick={onRetry} size="sm" type="button" variant="outline">重试</Button>
    </div>
  );
}

function contentEditorRequestFailure(error: unknown) {
  if (error instanceof ContentRequestError && error.detail) {
    return {
      code: error.detail.code,
      message: error.detail.message,
      requestId: error.detail.request_id,
    };
  }
  return {
    message: error instanceof Error ? error.message : '重新加载内容编辑器失败',
  };
}

function PanelSection({ children, title }: { children: ReactNode; title: string }) {
  return <section className="space-y-2"><h2 className="type-section-title">{title}</h2>{children}</section>;
}

function EmptyValue({ children = '暂无' }: { children?: ReactNode }) {
  return <p className="text-text-muted">{children}</p>;
}

function ContentEditorSkeleton({ taskId }: { taskId: string }) {
  const panel = <div className="space-y-3 p-4"><Skeleton className="h-5 w-24" /><Skeleton className="h-16" /><Skeleton className="h-24" /></div>;
  return (
    <article aria-busy="true" className="space-y-4" aria-labelledby="content-editor-loading">
      <h1 className="type-page-title" id="content-editor-loading">正在加载 Content Editor</h1>
      <p className="break-all font-mono text-sm text-text-muted">{taskId}</p>
      <WorkspaceShell ariaLabel="正在加载 Content Editor" context={{ label: '上下文', content: panel }} main={{ label: '内容文档', content: panel }} reference={{ label: '参考', content: panel }} />
    </article>
  );
}

function ContentEditorFailure({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  const kind = contentEditorContextErrorKind(error);
  const copy = {
    'not-found': ['未找到内容任务', '该任务不存在或已删除。'],
    forbidden: ['无法访问 Content Editor', '当前会话没有读取该内容任务的权限。'],
    generic: ['Content Editor 加载失败', error instanceof Error ? error.message : '读取编辑器时发生未知错误。'],
  }[kind];
  const requestId = error instanceof ContentRequestError ? error.detail?.request_id : undefined;
  return (
    <section className="space-y-3 rounded-xl border border-border-subtle bg-surface-panel p-4" role="alert">
      <h1 className="type-page-title">{copy[0]}</h1>
      <p className="text-text-secondary">{copy[1]}</p>
      {requestId && <p className="font-mono text-xs text-text-muted">请求 ID：{requestId}</p>}
      <div className="flex flex-wrap gap-2">
        <a className="rounded-md border border-border-default px-3 py-2 text-sm font-medium" href="/content/tasks">返回内容任务</a>
        {kind === 'generic' && <Button onClick={onRetry} type="button">重试</Button>}
      </div>
    </section>
  );
}

// 只比较编辑目标及服务端资格；作业轮询等参考信息不使表单过期。
function editorContextIdentity(context: ContentEditorContext) {
  const content = context.current_content;
  return JSON.stringify([
    context.task.id, context.task.revision, context.task.status,
    context.task.workflow_stage, context.task.primary_task, [...context.task.available_actions].sort(),
    content && [content.id, content.revision, content.status, content.workflow_stage,
      content.primary_task, [...content.available_actions].sort()],
  ]);
}

function assertNever(value: never): never {
  throw new Error(`Content Editor 收到未知动作：${String(value)}`);
}

export { ContentEditorPage };
export type { ContentEditorPageProps };
