import type { ReactNode } from 'react';

import { cn } from '@/shared/lib/utils';

type PanelVariant = 'solid' | 'glass' | 'raised' | 'inset';

const panelVariantClasses: Record<PanelVariant, string> = {
  solid:
    'border border-border-subtle/95 bg-surface-panel shadow-[var(--shadow-panel)]',
  glass: 'glass-panel',
  raised:
    'border border-border-default/80 bg-surface-panel shadow-[var(--shadow-raised)]',
  inset: 'border border-border-subtle/85 bg-surface-raised/75 shadow-none',
};

type PanelProps = {
  action?: ReactNode;
  children: ReactNode;
  className?: string;
  description?: ReactNode;
  flush?: boolean;
  title?: ReactNode;
  variant?: PanelVariant;
};

function Panel({
  action,
  children,
  className,
  description,
  flush = false,
  title,
  variant = 'solid',
}: PanelProps) {
  return (
    <section
      className={cn(
        'min-w-0 overflow-hidden rounded-[var(--radius-panel)]',
        panelVariantClasses[variant],
        className,
      )}
      data-panel-variant={variant}
    >
      {(title || description || action) && (
        <div
          className={cn(
            'flex flex-wrap items-start justify-between gap-3 px-5 pt-5 sm:px-6',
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

type MetricCardTone = 'neutral' | 'primary' | 'success' | 'warning' | 'danger';

const metricToneTopBarClasses: Record<MetricCardTone, string> = {
  neutral: '',
  primary:
    'before:absolute before:inset-x-0 before:top-0 before:h-[2.5px] before:bg-gradient-to-r before:from-[var(--chart-1)] before:to-[var(--chart-2)]/60',
  success:
    'before:absolute before:inset-x-0 before:top-0 before:h-[2.5px] before:bg-gradient-to-r before:from-[var(--success)] before:to-[var(--chart-3)]/60',
  warning:
    'before:absolute before:inset-x-0 before:top-0 before:h-[2.5px] before:bg-gradient-to-r before:from-[var(--warning)] before:to-[var(--warning)]/45',
  danger:
    'before:absolute before:inset-x-0 before:top-0 before:h-[2.5px] before:bg-gradient-to-r before:from-[var(--danger)] before:to-[var(--danger)]/45',
};

type MetricCardProps = {
  badge?: ReactNode;
  className?: string;
  featured?: boolean;
  footer?: ReactNode;
  label: ReactNode;
  subline?: ReactNode;
  tone?: MetricCardTone;
  trend?: ReactNode;
  value: ReactNode;
  variant?: 'solid' | 'glass';
  visual?: ReactNode;
};

function MetricCard({
  badge,
  className,
  featured = false,
  footer,
  label,
  subline,
  tone,
  trend,
  value,
  variant = 'solid',
  visual,
}: MetricCardProps) {
  const resolvedTone: MetricCardTone = tone ?? (featured ? 'primary' : 'neutral');

  return (
    <div
      className={cn(
        'relative min-w-0 overflow-hidden rounded-[var(--radius-kpi)] p-5 transition-[border-color,box-shadow] duration-150',
        variant === 'glass'
          ? 'glass-panel'
          : 'border border-border-subtle bg-surface-panel shadow-[var(--shadow-panel)]',
        metricToneTopBarClasses[resolvedTone],
        className,
      )}
      data-metric-tone={resolvedTone}
      data-metric-variant={variant}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-text-secondary">{label}</span>
        {(badge || trend) && (
          <div className="flex shrink-0 items-center gap-1.5">
            {trend}
            {badge}
          </div>
        )}
      </div>
      <div className="mt-2.5 flex items-center justify-between gap-3">
        <div className="type-kpi min-w-0 text-text-primary">{value}</div>
        {visual && <div className="shrink-0">{visual}</div>}
      </div>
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
  variant = 'solid',
}: {
  children: ReactNode;
  className?: string;
  columns?: 2 | 3 | 4;
  variant?: 'solid' | 'glass';
}) {
  const colsClass =
    columns === 2
      ? 'grid-cols-1 @[30rem]:grid-cols-2 @[30rem]:divide-x'
      : columns === 3
        ? 'grid-cols-1 @[30rem]:grid-cols-2 @[52rem]:grid-cols-3 @[52rem]:divide-x'
        : 'grid-cols-1 @[30rem]:grid-cols-2 @[60rem]:grid-cols-4 @[60rem]:divide-x';
  return (
    <div className={cn('@container min-w-0', className)}>
      <div
        className={cn(
          'grid divide-y divide-border-subtle overflow-hidden rounded-[var(--radius-kpi)] @[30rem]:divide-y-0',
          variant === 'glass'
            ? 'glass-panel'
            : 'border border-border-subtle bg-surface-panel shadow-[var(--shadow-panel)]',
          columns === 4 &&
            '@[30rem]:[&>*:nth-child(n+3)]:border-t @[30rem]:[&>*:nth-child(n+3)]:border-border-subtle @[60rem]:[&>*:nth-child(n+3)]:border-t-0 @[30rem]:[&>*:nth-child(even)]:border-l @[30rem]:[&>*:nth-child(even)]:border-border-subtle @[60rem]:[&>*:nth-child(even)]:border-l-0',
          colsClass,
        )}
        data-metric-strip-variant={variant}
      >
        {children}
      </div>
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
  visual?: ReactNode;
};

function MetricStripItem({
  accent = 'none',
  className,
  footer,
  label,
  meta,
  subline,
  value,
  visual,
}: MetricStripItemProps) {
  return (
    <div
      className={cn(
        'relative flex min-w-0 flex-col justify-between p-5 transition-colors duration-150 hover:bg-surface-hover/45 sm:px-6',
        accent === 'primary' &&
          'before:absolute before:inset-x-0 before:top-0 before:h-[2.5px] before:bg-gradient-to-r before:from-[var(--chart-1)] before:to-[var(--chart-2)]/55',
        accent === 'success' &&
          'before:absolute before:inset-x-0 before:top-0 before:h-[2.5px] before:bg-gradient-to-r before:from-[var(--success)] before:to-[var(--chart-3)]/55',
        className,
      )}
    >
      <div>
        <div className="flex items-baseline justify-between gap-2">
          <span className="text-xs font-medium text-text-secondary">{label}</span>
          {meta && <span className="shrink-0 text-[11px] text-text-tertiary">{meta}</span>}
        </div>
        <div className="mt-2.5 flex min-h-[2.875rem] items-center justify-between gap-3">
          <div className="type-kpi min-w-0 text-text-primary">{value}</div>
          {visual && <div className="shrink-0">{visual}</div>}
        </div>
        {subline && (
          <div className="mt-2.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs leading-relaxed text-text-muted">
            {subline}
          </div>
        )}
      </div>
      {footer && (
        <div className="mt-3.5 border-t border-border-subtle/80 pt-2.5 text-xs leading-relaxed text-text-tertiary">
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
  nextStep?: ReactNode;
  reason?: ReactNode;
  title: ReactNode;
};

function DefaultEmptyGraphic() {
  return (
    <svg aria-hidden="true" className="size-6" fill="none" viewBox="0 0 24 24">
      <rect
        height="16"
        rx="3.5"
        stroke="currentColor"
        strokeOpacity="0.32"
        strokeWidth="1.5"
        width="18"
        x="3"
        y="4"
      />
      <path
        d="M6.5 13.5h2.4l1.6-4.2 2.4 6.2 1.8-3.8h2.8"
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth="1.7"
      />
    </svg>
  );
}

function EmptyState({
  action,
  className,
  description,
  icon,
  nextStep,
  reason,
  title,
}: EmptyStateProps) {
  return (
    <div className={cn('flex flex-col items-center justify-center px-6 py-14 text-center', className)}>
      <div
        aria-hidden="true"
        className="mb-4 flex size-14 items-center justify-center rounded-2xl border border-border-subtle bg-gradient-to-b from-surface-panel to-surface-raised text-primary shadow-[var(--shadow-panel)] ring-4 ring-surface-raised/60"
      >
        {icon ?? <DefaultEmptyGraphic />}
      </div>
      <h2 className="text-base font-semibold tracking-[-0.01em] text-text-primary">{title}</h2>
      {(description || reason) && (
        <p className="mt-2 max-w-md text-[13px] leading-relaxed text-text-muted">
          {reason ?? description}
        </p>
      )}
      {nextStep && (
        <p className="mt-1.5 max-w-md text-xs leading-relaxed text-text-tertiary">
          下一步建议：{nextStep}
        </p>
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
        'relative inline-flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-[10px]',
        inverted
          ? 'bg-surface-panel shadow-[var(--shadow-panel)] ring-1 ring-border-subtle'
          : 'bg-cta-primary shadow-[0_1px_2px_rgba(15,23,42,0.22),inset_0_1px_0_rgba(255,255,255,0.14)] ring-1 ring-white/10',
        className,
      )}
    >
      <svg className="size-[18px]" fill="none" viewBox="0 0 20 20">
        <rect
          fill={inverted ? 'var(--text-primary)' : 'var(--cta-primary-foreground)'}
          fillOpacity="0.72"
          height="6.5"
          rx="1.25"
          width="2.6"
          x="3"
          y="9.5"
        />
        <rect
          fill="var(--chart-1)"
          height="13.5"
          rx="1.25"
          width="2.8"
          x="8.6"
          y="2.5"
        />
        <rect
          fill="var(--chart-2)"
          height="9.5"
          rx="1.25"
          width="2.6"
          x="14.4"
          y="6.5"
        />
      </svg>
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
  MetricCardTone,
  MetricStripItemProps,
  PanelProps,
  PanelVariant,
};
