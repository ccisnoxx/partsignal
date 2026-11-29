import { SearchIcon } from 'lucide-react';
import type { ReactNode } from 'react';

import { cn } from '@/shared/lib/utils';

type PanelProps = {
  action?: ReactNode;
  children: ReactNode;
  className?: string;
  description?: ReactNode;
  flush?: boolean;
  title?: ReactNode;
};

function Panel({
  action,
  children,
  className,
  description,
  flush = false,
  title,
}: PanelProps) {
  return (
    <section
      className={cn(
        'min-w-0 overflow-hidden rounded-[var(--radius-panel)] border border-border-subtle bg-surface-panel shadow-[var(--shadow-panel)]',
        className,
      )}
    >
      {(title || description || action) && (
        <div
          className={cn(
            'flex flex-wrap items-start justify-between gap-3 px-5 pt-4.5 sm:px-6',
            flush ? 'border-b border-border-subtle pb-4' : 'pb-0',
          )}
        >
          <div className="min-w-0">
            {title && <h2 className="type-section-title text-text-primary">{title}</h2>}
            {description && (
              <p className="mt-1 text-xs leading-relaxed text-text-muted">{description}</p>
            )}
          </div>
          {action && <div className="flex shrink-0 flex-wrap items-center gap-2">{action}</div>}
        </div>
      )}
      <div className={cn(flush ? 'p-0' : 'p-5 sm:px-6')}>{children}</div>
    </section>
  );
}

type MetricCardProps = {
  badge?: ReactNode;
  className?: string;
  featured?: boolean;
  footer?: ReactNode;
  label: ReactNode;
  subline?: ReactNode;
  value: ReactNode;
};

function MetricCard({
  badge,
  className,
  featured = false,
  footer,
  label,
  subline,
  value,
}: MetricCardProps) {
  return (
    <div
      className={cn(
        'min-w-0 rounded-[var(--radius-panel)] border border-border-subtle bg-surface-panel p-5 shadow-[var(--shadow-panel)]',
        featured && 'border-t-2 border-t-primary pt-[19px]',
        className,
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-text-secondary">{label}</span>
        {badge && <div className="shrink-0">{badge}</div>}
      </div>
      <div className="type-kpi mt-2.5 text-text-primary">{value}</div>
      {subline && (
        <div className="mt-2.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs leading-relaxed text-text-muted">
          {subline}
        </div>
      )}
      {footer && (
        <div className="mt-3 border-t border-border-subtle pt-2.5 text-xs leading-relaxed text-text-tertiary">
          {footer}
        </div>
      )}
    </div>
  );
}

function MetricGrid({
  children,
  className,
  columns = 4,
}: {
  children: ReactNode;
  className?: string;
  columns?: 2 | 3 | 4;
}) {
  const colsClass =
    columns === 2
      ? 'grid-cols-1 sm:grid-cols-2'
      : columns === 3
        ? 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3'
        : 'grid-cols-1 sm:grid-cols-2 xl:grid-cols-4';
  return <div className={cn('grid gap-4', colsClass, className)}>{children}</div>;
}

function MetricStrip({
  children,
  className,
  columns = 4,
}: {
  children: ReactNode;
  className?: string;
  columns?: 2 | 3 | 4;
}) {
  const colsClass =
    columns === 2
      ? 'grid-cols-1 sm:grid-cols-2 sm:divide-x'
      : columns === 3
        ? 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 lg:divide-x'
        : 'grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 xl:divide-x';
  return (
    <div
      className={cn(
        'grid divide-y divide-border-subtle overflow-hidden rounded-[var(--radius-panel)] border border-border-subtle bg-surface-panel shadow-[var(--shadow-panel)] sm:divide-y-0',
        columns === 4 && 'sm:[&>*:nth-child(n+3)]:border-t sm:[&>*:nth-child(n+3)]:border-border-subtle xl:[&>*:nth-child(n+3)]:border-t-0 sm:[&>*:nth-child(even)]:border-l sm:[&>*:nth-child(even)]:border-border-subtle xl:[&>*:nth-child(even)]:border-l-0',
        colsClass,
        className,
      )}
    >
      {children}
    </div>
  );
}

type MetricStripItemProps = {
  accent?: 'primary' | 'success' | 'none';
  className?: string;
  footer?: ReactNode;
  label: ReactNode;
  meta?: ReactNode;
  subline?: ReactNode;
  value: ReactNode;
};

function MetricStripItem({
  accent = 'none',
  className,
  footer,
  label,
  meta,
  subline,
  value,
}: MetricStripItemProps) {
  return (
    <div
      className={cn(
        'relative flex min-w-0 flex-col justify-between p-5',
        accent === 'primary' && 'before:absolute before:inset-x-0 before:top-0 before:h-[2px] before:bg-primary',
        accent === 'success' && 'before:absolute before:inset-x-0 before:top-0 before:h-[2px] before:bg-success',
        className,
      )}
    >
      <div>
        <div className="flex items-baseline justify-between gap-2">
          <span className="text-xs font-medium text-text-secondary">{label}</span>
          {meta && <span className="shrink-0 text-[11px] text-text-tertiary">{meta}</span>}
        </div>
        <div className="type-kpi mt-2.5 text-text-primary">{value}</div>
        {subline && (
          <div className="mt-2.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs leading-relaxed text-text-muted">
            {subline}
          </div>
        )}
      </div>
      {footer && (
        <div className="mt-3.5 min-h-[2.75rem] border-t border-border-subtle pt-2.5 text-xs leading-relaxed text-text-tertiary">
          {footer}
        </div>
      )}
    </div>
  );
}

type KeyValueItem = {
  key?: string;
  label: ReactNode;
  value: ReactNode;
};

function KeyValueList({
  className,
  items,
}: {
  className?: string;
  items: readonly KeyValueItem[];
}) {
  return (
    <dl className={cn('divide-y divide-border-subtle', className)}>
      {items.map((item, idx) => (
        <div
          className="grid grid-cols-[6.5rem_minmax(0,1fr)] gap-3 py-2.5 text-[13px] leading-relaxed first:pt-0 last:pb-0 sm:grid-cols-[7.5rem_minmax(0,1fr)]"
          key={item.key ?? `${String(item.label)}-${idx}`}
        >
          <dt className="text-text-muted">{item.label}</dt>
          <dd className="min-w-0 break-words text-text-primary">{item.value}</dd>
        </div>
      ))}
    </dl>
  );
}

type EmptyStateProps = {
  action?: ReactNode;
  className?: string;
  description?: ReactNode;
  icon?: ReactNode;
  title: ReactNode;
};

function EmptyState({ action, className, description, icon, title }: EmptyStateProps) {
  return (
    <div className={cn('flex flex-col items-center justify-center px-6 py-14 text-center', className)}>
      <div
        aria-hidden="true"
        className="mb-4 flex size-14 items-center justify-center rounded-[var(--radius-overlay)] border border-border-subtle bg-surface-raised text-primary"
      >
        {icon ?? <SearchIcon className="size-6" />}
      </div>
      <h2 className="text-base font-semibold text-text-primary">{title}</h2>
      {description && (
        <p className="mt-2 max-w-md text-[13px] leading-relaxed text-text-muted">{description}</p>
      )}
      {action && <div className="mt-5 flex flex-wrap items-center justify-center gap-2">{action}</div>}
    </div>
  );
}

function BrandMark({
  className,
  inverted = false,
}: {
  className?: string;
  inverted?: boolean;
}) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        'inline-flex h-8 w-8 shrink-0 items-center justify-center gap-[3px] rounded-[8px]',
        inverted ? 'bg-surface-panel ring-1 ring-border-subtle' : 'bg-cta-primary',
        className,
      )}
    >
      <span
        className={cn(
          'h-[9px] w-[2.5px] rounded-[1.5px]',
          inverted ? 'bg-text-primary' : 'bg-cta-primary-foreground/85',
        )}
      />
      <span className="h-[16px] w-[2.5px] rounded-[1.5px] bg-primary" />
      <span
        className={cn(
          'h-[12px] w-[2.5px] rounded-[1.5px]',
          inverted ? 'bg-text-primary' : 'bg-cta-primary-foreground/85',
        )}
      />
    </span>
  );
}

export {
  BrandMark,
  EmptyState,
  KeyValueList,
  MetricCard,
  MetricGrid,
  MetricStrip,
  MetricStripItem,
  Panel,
};
export type {
  EmptyStateProps,
  KeyValueItem,
  MetricCardProps,
  MetricStripItemProps,
  PanelProps,
};
