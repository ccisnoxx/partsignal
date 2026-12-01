import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useCallback, useRef, useState, type ReactNode } from 'react';

import {
  capturePrincipalContinuation,
  type PrincipalContinuation,
} from '@/app/auth/principal-epoch';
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
import type { components } from '@/shared/api/generated/schema';
import {
  ContentRequestError,
  archiveContentTask,
  cancelContentTask,
  contentKeys,
  deleteContentTask,
  permanentlyDeleteContentTask,
  restoreContentTask,
} from './content.api';
import type {
  ContentTaskActionState,
  ContentTaskAvailableAction,
} from './content-task-actions';

import { DeletionRecoveryDialog, PermanentDeleteTaskDialog } from './content-task-deletion-dialogs';

type PermanentDeletionPreview = components['schemas']['ContentTaskPermanentDeletionPreview'];
type DeletionBlocker = components['schemas']['DeletionBlocker'];

type LifecycleVariables =
  | { action: 'CANCEL'; task: ContentTaskActionState; comment: string }
  | { action: 'DELETE' | 'ARCHIVE' | 'RESTORE'; task: ContentTaskActionState }
  | {
      action: 'PERMANENT_DELETE';
      task: ContentTaskActionState;
      preview: PermanentDeletionPreview;
      confirmationText: string;
    };

type GuardedLifecycleVariables = LifecycleVariables & {
  continuation: PrincipalContinuation;
};

type UseContentTaskLifecycleOptions = {
  csrfToken: string | null;
  onDeleted?: (taskId: string) => Promise<void> | void;
  resolveTask: (taskId: string) => ContentTaskActionState | undefined;
};

function useContentTaskLifecycle({
  csrfToken,
  onDeleted,
  resolveTask,
}: UseContentTaskLifecycleOptions) {
  const queryClient = useQueryClient();
  const [cancelTargetId, setCancelTargetId] = useState<string>();
  const [conditionsTargetId, setConditionsTargetId] = useState<string>();
  const [permanentTargetId, setPermanentTargetId] = useState<string>();
  const [deleteConflicts, setDeleteConflicts] = useState<Record<string, ContentRequestError>>({});
  const [recoveryTargetId, setRecoveryTargetId] = useState<string>();
  const commandPending = useRef(false);
  const [notice, setNotice] = useState<string | null>(null);
  const focusReturnRef = useRef<HTMLElement | null>(null);
  const lifecycle = useMutation({
    retry: false,
    mutationFn: async (variables: GuardedLifecycleVariables) => {
      switch (variables.action) {
        case 'CANCEL':
          return cancelContentTask(variables.task, variables.comment, csrfToken);
        case 'DELETE':
          return deleteContentTask(variables.task, csrfToken);
        case 'ARCHIVE':
          return archiveContentTask(variables.task, csrfToken);
        case 'RESTORE':
          return restoreContentTask(variables.task, csrfToken);
        case 'PERMANENT_DELETE':
          return permanentlyDeleteContentTask(
            variables.task.id,
            variables.preview,
            variables.confirmationText,
            csrfToken,
          );
        default:
          return assertNever(variables);
      }
    },
    onSuccess: async (_, variables) => {
      if (!variables.continuation.isCurrent()) return;
      setNotice(lifecycleSuccessMessage(variables.action));
      if (variables.action === 'CANCEL') setCancelTargetId(undefined);
      if (variables.action === 'PERMANENT_DELETE') setPermanentTargetId(undefined);
      const deleted = variables.action === 'DELETE' || variables.action === 'PERMANENT_DELETE';
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: contentKeys.detail(variables.task.id),
          refetchType: deleted ? 'none' : 'active',
        }),
        queryClient.invalidateQueries({ queryKey: contentKeys.lists() }),
        queryClient.invalidateQueries({
          queryKey: contentKeys.permanentDeletionPreview(variables.task.id),
          refetchType: 'none',
        }),
      ]);
      if (!variables.continuation.isCurrent()) return;
      if (deleted) await onDeleted?.(variables.task.id);
    },
    onError: async (error, variables) => {
      if (!variables.continuation.isCurrent()) return;
      if (variables.action === 'PERMANENT_DELETE') setPermanentTargetId(undefined);
      if (variables.action === 'DELETE' && error instanceof ContentRequestError
        && (error.detail?.code === 'GEO_OBSERVATION_CONTEXT_INCOMPLETE' || error.detail?.code === 'GEO_OBSERVATION_CHAIN_CHANGED')) {
        setDeleteConflicts((current) => ({ ...current, [variables.task.id]: error }));
        setRecoveryTargetId(variables.task.id);
      }
      if (variables.action === 'PERMANENT_DELETE' || (error instanceof ContentRequestError && (error.status === 404 || error.status === 409))) {
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: contentKeys.detail(variables.task.id) }),
          queryClient.invalidateQueries({ queryKey: contentKeys.lists() }),
          queryClient.invalidateQueries({
            queryKey: contentKeys.permanentDeletionPreview(variables.task.id),
            refetchType: 'none',
          }),
        ]);
      }
    },
    onSettled: () => { commandPending.current = false; },
  });
  const { mutate, reset } = lifecycle;
  const runLifecycle = useCallback((variables: LifecycleVariables) => {
    if (commandPending.current) return;
    const current = resolveTask(variables.task.id);
    if ((variables.action === 'DELETE' || variables.action === 'PERMANENT_DELETE')
      && !current?.available_actions.includes(variables.action)) return;
    const continuation = capturePrincipalContinuation(queryClient);
    commandPending.current = true;
    mutate({ ...variables, continuation });
  }, [mutate, queryClient, resolveTask]);

  const handleCommand = useCallback((
    command: string,
    task: ContentTaskActionState,
    focusReturn?: HTMLElement | null,
  ) => {
    if (commandPending.current) return;
    if (command === 'delete-content-task' && deleteConflicts[task.id]) {
      focusReturnRef.current = focusReturn ?? null;
      setRecoveryTargetId(task.id);
      return;
    }
    reset();
    setNotice(null);
    switch (command) {
      case 'cancel-content-task':
        focusReturnRef.current = focusReturn ?? null;
        setCancelTargetId(task.id);
        return;
      case 'delete-content-task':
        focusReturnRef.current = focusReturn ?? null;
        runLifecycle({ action: 'DELETE', task });
        return;
      case 'archive-content-task':
        runLifecycle({ action: 'ARCHIVE', task });
        return;
      case 'restore-content-task':
        runLifecycle({ action: 'RESTORE', task });
        return;
      case 'permanently-delete-content-task':
        focusReturnRef.current = focusReturn ?? null;
        setPermanentTargetId(task.id);
        return;
      case 'view-delete-conditions':
        focusReturnRef.current = focusReturn ?? null;
        setConditionsTargetId(task.id);
        return;
      default:
        throw new Error(`Content Tasks 收到未知页面命令：${command}`);
    }
  }, [deleteConflicts, reset, runLifecycle]);

  const pendingAction = lifecycle.isPending ? lifecycle.variables?.action : undefined;
  const cancelTarget = cancelTargetId ? resolveTask(cancelTargetId) : undefined;
  const conditionsTarget = conditionsTargetId ? resolveTask(conditionsTargetId) : undefined;
  const permanentTarget = permanentTargetId ? resolveTask(permanentTargetId) : undefined;
  const recoveryTarget = recoveryTargetId ? resolveTask(recoveryTargetId) : undefined;
  const recoveryError = recoveryTarget ? deleteConflicts[recoveryTarget.id] : undefined;
  const dialogs = (
    <>
      <CancelTaskDialog
        error={lifecycle.error}
        finalFocus={() => resolveFocusReturn(focusReturnRef)}
        onClose={() => setCancelTargetId(undefined)}
        onSubmit={(comment) => {
          if (cancelTarget) runLifecycle({ action: 'CANCEL', task: cancelTarget, comment });
        }}
        open={Boolean(cancelTarget)}
        pending={lifecycle.isPending && lifecycle.variables?.action === 'CANCEL'}
        task={cancelTarget}
      />
      <DeletionConditionsDialog
        finalFocus={() => resolveFocusReturn(focusReturnRef)}
        onClose={() => setConditionsTargetId(undefined)}
        onRefresh={() => Promise.all([
          queryClient.invalidateQueries({ queryKey: contentKeys.detail(conditionsTargetId ?? '') }),
          queryClient.invalidateQueries({ queryKey: contentKeys.lists() }),
        ]).then(() => undefined)}
        open={Boolean(conditionsTarget?.deletion?.blockers.length)}
        task={conditionsTarget}
      />
      {recoveryTarget && recoveryError && (
        <DeletionRecoveryDialog
          key={recoveryTarget.id}
          task={recoveryTarget}
          error={recoveryError}
          finalFocus={() => resolveFocusReturn(focusReturnRef)}
          onClose={() => setRecoveryTargetId(undefined)}
          onRecovered={() => {
            setDeleteConflicts((current) => {
              const next = { ...current };
              delete next[recoveryTarget.id];
              return next;
            });
            setRecoveryTargetId(undefined);
            reset();
          }}
        />
      )}
      <PermanentDeleteTaskDialog
        finalFocus={() => resolveFocusReturn(focusReturnRef)}
        onClose={() => setPermanentTargetId(undefined)}
        onSubmit={(preview, confirmationText) => {
          if (permanentTarget) {
            runLifecycle({
              action: 'PERMANENT_DELETE',
              task: permanentTarget,
              preview,
              confirmationText,
            });
          }
        }}
        open={Boolean(permanentTarget)}
        pending={lifecycle.isPending && lifecycle.variables?.action === 'PERMANENT_DELETE'}
        task={permanentTarget}
      />
    </>
  );

  return {
    dialogs,
    error: lifecycle.error,
    handleCommand,
    notice,
    pendingAction: pendingAction as ContentTaskAvailableAction | undefined,
    reset,
  };
}

function CancelTaskDialog({
  error,
  finalFocus,
  onClose,
  onSubmit,
  open,
  pending,
  task,
}: {
  error: unknown;
  finalFocus: () => HTMLElement | null;
  onClose: () => void;
  onSubmit: (comment: string) => void;
  open: boolean;
  pending: boolean;
  task?: ContentTaskActionState;
}) {
  const [comment, setComment] = useState('');
  return (
    <Dialog
      onOpenChange={(next) => !next && !pending && onClose()}
      onOpenChangeComplete={(next) => !next && setComment('')}
      open={open}
    >
      <DialogContent finalFocus={finalFocus}>
        <DialogHeader>
          <DialogTitle>取消任务“{task?.identifier}”</DialogTitle>
          <DialogDescription>取消后任务进入终态；请按实际情况填写说明。</DialogDescription>
        </DialogHeader>
        <label className="space-y-1 text-sm">
          <span className="font-medium">取消说明</span>
          <textarea
            className="min-h-24 w-full rounded-lg border border-input bg-transparent px-2.5 py-2 outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
            onChange={(event) => setComment(event.currentTarget.value)}
            value={comment}
          />
        </label>
        {Boolean(error) && (
          <p className="text-sm text-destructive" role="alert">{errorMessage(error)}</p>
        )}
        <DialogFooter>
          <DialogClose disabled={pending} render={<Button variant="outline" />}>返回</DialogClose>
          <Button
            disabled={pending}
            onClick={() => onSubmit(comment)}
            type="button"
            variant="destructive"
          >
            {pending ? '正在取消…' : '确认取消'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const blockerLabels = {
  FACT_VERSION: '事实版本',
  CONTENT_TASK: '内容任务',
  GEO_OBSERVATION: 'GEO 观测',
  GEO_ANALYSIS: 'GEO 分析历史',
  GEO_SUBJECT: 'GEO 监测对象',
  GEO_PROMPT_VARIANT: 'GEO 问题变体',
  CONTENT_VERSION: '内容版本',
  GENERATION_JOB: '运行中的生成作业',
  PUBLISHED_ARTICLE: '已发布成果',
  PLATFORM_PROFILE: '具体平台',
  PLATFORM_ACCOUNT: '平台账号',
  PUBLICATION_WORK: '发布工作',
  PROTECTED_CONTENT_VERSION: '受保护内容版本',
  PUBLISHED_CONTENT_ISSUE: '发布内容问题',
  GEO_OPTIMIZATION_SOURCE: 'GEO 优化来源',
  GEO_OPPORTUNITY_ACTION: 'GEO 机会行动',
  GEO_INTERVENTION: 'GEO 干预归因记录',
  OPERATING_COST_ENTRY: '运营费用台账记录',
  CONTENT_CAMPAIGN: '内容活动',
  PRODUCT_MATERIAL: '产品资料附件',
  ARTICLE: '文章台账',
  ARTICLE_AI_GENERATION: '文章 AI 生稿快照',
  ARTICLE_AI_GENERATION_JOB: '文章 AI 生稿任务',
  USER_BUSINESS_HISTORY: '用户业务历史',
} satisfies Record<DeletionBlocker['type'], string>;

function DeletionConditionsDialog({
  finalFocus,
  onClose,
  onRefresh,
  open,
  task,
}: {
  finalFocus: () => HTMLElement | null;
  onClose: () => void;
  onRefresh: () => Promise<void>;
  open: boolean;
  task?: ContentTaskActionState;
}) {
  return (
    <Dialog onOpenChange={(next) => !next && onClose()} open={open}>
      <DialogContent finalFocus={finalFocus}>
        <DialogHeader>
          <DialogTitle>任务“{task?.identifier}”暂不可删除</DialogTitle>
          <DialogDescription>请先处理以下服务端权威阻断关系，再重新检查。</DialogDescription>
        </DialogHeader>
        <ul className="space-y-2">
          {task?.deletion?.blockers.map((blocker) => (
            <li className="flex justify-between gap-4 rounded-lg border p-3" key={blocker.type}>
              <span>{blockerLabels[blocker.type]}</span>
              <span className="font-mono">{blocker.count}</span>
            </li>
          ))}
        </ul>
        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>返回</DialogClose>
          <Button onClick={() => void onRefresh()} type="button">重新检查</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}


function lifecycleSuccessMessage(action: LifecycleVariables['action']) {
  switch (action) {
    case 'CANCEL': return '内容任务已取消。';
    case 'DELETE': return '内容任务已删除。';
    case 'ARCHIVE': return '内容任务已归档。';
    case 'RESTORE': return '内容任务已恢复。';
    case 'PERMANENT_DELETE': return '内容任务已永久删除。';
    default: return assertNever(action);
  }
}

function resolveFocusReturn(focusReturnRef: { current: HTMLElement | null }) {
  const previous = focusReturnRef.current;
  if (!previous || previous.isConnected) return previous;
  const label = previous.getAttribute('aria-label');
  if (!label) return null;
  return Array.from(document.querySelectorAll<HTMLElement>('[aria-label]'))
    .find((element) => element.getAttribute('aria-label') === label) ?? null;
}

function errorMessage(error: unknown): ReactNode {
  return error instanceof Error ? error.message : String(error);
}

function assertNever(value: never): never {
  throw new Error(`Content Tasks 收到未处理值：${String(value)}`);
}

export { useContentTaskLifecycle };
