import type { ReactNode } from 'react';

import { cn } from '@/shared/lib/utils';

type SegmentedFilterItem = {
  active: boolean;
  badge?: ReactNode;
  key: string;
  label: string;
  onSelect: () => void;
};

type SegmentedFilterProps = {
  ariaLabel: string;
  className?: string;
  items: readonly SegmentedFilterItem[];
};

/**
 * 列表级分段筛选器：使用 `role="group"` + `aria-pressed`，
 * 与页面级路由切换 `SubNavTabs`（`aria-current="page"`）严格区分语义。
 */
function SegmentedFilter({ ariaLabel, className, items }: SegmentedFilterProps) {
  return (
    <div
      aria-label={ariaLabel}
      className={cn(
        'inline-flex max-w-full min-w-0 flex-wrap items-center gap-1 rounded-2xl border border-border-subtle bg-surface-raised/85 p-1',
        className,
      )}
      role="group"
    >
      {items.map((item) => (
        <button
          aria-pressed={item.active}
          className={cn(
            'inline-flex min-h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-3 py-1 text-xs font-medium outline-none transition-[color,background-color,box-shadow] duration-150 focus-visible:ring-[length:var(--focus-ring-width)] focus-visible:ring-ring/50',
            item.active
              ? 'bg-surface-control-active font-semibold text-text-primary shadow-[var(--shadow-panel)] ring-1 ring-border-subtle/85'
              : 'text-text-muted hover:bg-surface-panel/60 hover:text-text-primary',
          )}
          key={item.key}
          onClick={item.onSelect}
          type="button"
        >
          <span>{item.label}</span>
          {item.badge !== undefined && <span className="text-[11px] opacity-80">{item.badge}</span>}
        </button>
      ))}
    </div>
  );
}

export { SegmentedFilter };
export type { SegmentedFilterItem, SegmentedFilterProps };
