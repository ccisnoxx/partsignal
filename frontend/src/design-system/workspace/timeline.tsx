import type { ReactNode } from 'react';

import { cn } from '@/shared/lib/utils';

type TimelineItem = {
  id: string;
  title: string;
  description?: string;
  meta?: ReactNode;
  content?: ReactNode;
};

type TimelineProps = {
  items: readonly TimelineItem[];
  emptyMessage?: string;
  className?: string;
};

function Timeline({ className, emptyMessage = '暂无记录', items }: TimelineProps) {
  if (items.length === 0) {
    return <p className={cn('text-sm text-text-muted', className)}>{emptyMessage}</p>;
  }

  return (
    <ol className={cn('pl-2', className)}>
      {items.map((item, index) => (
        <li
          className="relative border-l border-border-default pb-5 pl-5 last:border-l-transparent last:pb-0"
          key={item.id}
        >
          <span
            aria-hidden="true"
            className={cn(
              'absolute top-1 -left-[5px] size-[9px] rounded-full ring-2 ring-surface-panel',
              index === 0 ? 'bg-primary' : 'bg-border-strong/60',
            )}
          />
          <div className="flex flex-wrap items-start justify-between gap-2">
            <p className="text-[13px] font-medium text-text-primary">{item.title}</p>
            {item.meta && <div className="text-xs text-text-muted">{item.meta}</div>}
          </div>
          {item.description && <p className="mt-1 text-xs leading-relaxed text-text-muted">{item.description}</p>}
          {item.content && <div className="mt-3">{item.content}</div>}
        </li>
      ))}
    </ol>
  );
}

export { Timeline };
export type { TimelineItem, TimelineProps };
