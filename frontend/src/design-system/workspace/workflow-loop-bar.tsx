import { ArrowRightIcon, CheckIcon } from 'lucide-react';
import type { ReactNode } from 'react';

import { cn } from '@/shared/lib/utils';
import { workflowLoopStages, type WorkflowLoopStageKey } from '@/shared/ui-copy';

type WorkflowLoopBarProps = {
  blocker?: ReactNode;
  className?: string;
  completedStages?: readonly WorkflowLoopStageKey[];
  currentStage: WorkflowLoopStageKey;
  nextTask?: ReactNode;
  stageLinks?: Partial<Record<WorkflowLoopStageKey, string>>;
  title?: string;
};

/**
 * 业务闭环导航条：纯展示组件，不自行推导服务端动作资格。
 * 呈现「产品事实 → 内容任务 → 审核 → 发布 → 监测 → 优化 → 复测」的当前阶段与下一步指引。
 */
function WorkflowLoopBar({
  blocker,
  className,
  completedStages = [],
  currentStage,
  nextTask,
  stageLinks,
  title = '业务闭环路径',
}: WorkflowLoopBarProps) {
  const completedSet = new Set<WorkflowLoopStageKey>(completedStages);
  const currentIndex = workflowLoopStages.findIndex((stage) => stage.key === currentStage);

  return (
    <section
      aria-label={title}
      className={cn(
        'min-w-0 rounded-[var(--radius-panel)] border border-border-subtle bg-surface-panel px-4 py-3.5 shadow-[var(--shadow-panel)] sm:px-5',
        className,
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5">
        <span className="text-xs font-semibold text-text-secondary">{title}</span>
        {nextTask && (
          <span className="text-xs text-text-muted">
            下一步：<strong className="font-semibold text-text-primary">{nextTask}</strong>
          </span>
        )}
      </div>
      <ol className="flex flex-wrap items-center gap-1.5">
        {workflowLoopStages.map((stage, index) => {
          const isCurrent = stage.key === currentStage;
          const isCompleted = completedSet.has(stage.key) || (!isCurrent && currentIndex > index);
          const href = stageLinks?.[stage.key];

          const pillClass = cn(
            'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors duration-150',
            isCurrent
              ? 'border-info-border bg-info-surface font-semibold text-info shadow-xs'
              : isCompleted
                ? 'border-success-border/75 bg-success-surface text-success'
                : 'border-border-subtle bg-surface-raised/70 text-text-tertiary',
            href && 'hover:border-border-default hover:text-text-primary focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50',
          );

          return (
            <li className="flex items-center gap-1.5" key={stage.key}>
              {href ? (
                <a
                  aria-current={isCurrent ? 'step' : undefined}
                  className={pillClass}
                  href={href}
                >
                  {isCompleted && <CheckIcon aria-hidden="true" className="size-3 shrink-0" />}
                  <span>{stage.label}</span>
                </a>
              ) : (
                <span
                  aria-current={isCurrent ? 'step' : undefined}
                  className={pillClass}
                >
                  {isCompleted && <CheckIcon aria-hidden="true" className="size-3 shrink-0" />}
                  <span>{stage.label}</span>
                </span>
              )}
              {index < workflowLoopStages.length - 1 && (
                <ArrowRightIcon aria-hidden="true" className="size-3 shrink-0 text-text-disabled" />
              )}
            </li>
          );
        })}
      </ol>
      {blocker && (
        <p className="mt-2.5 border-t border-border-subtle/80 pt-2 text-xs text-warning">
          当前阻塞：{blocker}
        </p>
      )}
    </section>
  );
}

export { WorkflowLoopBar };
export type { WorkflowLoopBarProps };
