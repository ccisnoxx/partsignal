import { useId, type ReactNode } from 'react';

import { Badge } from '@/design-system/primitives/badge';
import { cn } from '@/shared/lib/utils';

function clampUnit(value: number): number {
  return Math.min(1, Math.max(0, value));
}

type SparklineProps = {
  className?: string;
  height?: number;
  tone?: 'primary' | 'success';
  values: readonly (number | null | undefined)[];
  width?: number;
};

/** 轻量迷你趋势图：用于 KPI 卡片伴随展示，严格保留 null 断线，不向缺失桶补零。 */
function Sparkline({
  className,
  height = 30,
  tone = 'primary',
  values,
  width = 84,
}: SparklineProps) {
  const gradientId = useId();
  const validCount = values.filter((v): v is number => v !== null && v !== undefined && Number.isFinite(v)).length;
  if (validCount === 0) return null;

  const padX = 3;
  const padY = 4;
  const spanX = Math.max(1, width - padX * 2);
  const spanY = Math.max(1, height - padY * 2);
  const strokeVar = tone === 'success' ? 'var(--chart-2)' : 'var(--chart-1)';

  const coords = values.map((v, idx) => ({
    x: values.length <= 1 ? width / 2 : padX + (idx / (values.length - 1)) * spanX,
    y: v === null || v === undefined || !Number.isFinite(v) ? null : padY + (1 - clampUnit(v)) * spanY,
  }));

  const segments: Array<Array<{ x: number; y: number }>> = [];
  let active: Array<{ x: number; y: number }> = [];
  for (const pt of coords) {
    if (pt.y === null) {
      if (active.length > 0) {
        segments.push(active);
        active = [];
      }
    } else {
      active.push({ x: pt.x, y: pt.y });
    }
  }
  if (active.length > 0) segments.push(active);

  const lastValid = [...coords].reverse().find((c) => c.y !== null);

  return (
    <svg
      aria-hidden="true"
      className={cn('block shrink-0 overflow-visible', className)}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      width={width}
    >
      <defs>
        <linearGradient id={gradientId} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0%" stopColor={strokeVar} stopOpacity="0.22" />
          <stop offset="100%" stopColor={strokeVar} stopOpacity="0" />
        </linearGradient>
      </defs>

      <line
        stroke="var(--chart-grid)"
        strokeDasharray="2 2"
        strokeWidth="1"
        x1={padX}
        x2={width - padX}
        y1={height - padY}
        y2={height - padY}
      />

      {segments.map((seg, idx) => {
        if (seg.length < 2) return null;
        const linePath = seg
          .map((pt, i) => `${i === 0 ? 'M' : 'L'}${pt.x.toFixed(1)},${pt.y.toFixed(1)}`)
          .join(' ');
        const areaPath = `${linePath} L${seg[seg.length - 1]!.x.toFixed(1)},${height - padY} L${seg[0]!.x.toFixed(1)},${height - padY} Z`;
        return (
          <g key={`spark-seg-${idx}`}>
            <path d={areaPath} fill={`url(#${gradientId})`} />
            <path
              d={linePath}
              fill="none"
              stroke={strokeVar}
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth="1.75"
            />
          </g>
        );
      })}

      {lastValid && lastValid.y !== null && (
        <circle
          cx={lastValid.x}
          cy={lastValid.y}
          fill="var(--surface-panel)"
          r="2.75"
          stroke={strokeVar}
          strokeWidth="1.75"
        />
      )}
    </svg>
  );
}

type RingProgressProps = {
  ariaLabel?: string;
  centerLabel?: ReactNode;
  className?: string;
  size?: number;
  strokeWidth?: number;
  tone?: 'primary' | 'success';
  value: number | null | undefined;
};

/** 精密环形进度/覆盖率原语：遵循无样本不补零原则（value=null 仅显示静默轨道）。 */
function RingProgress({
  ariaLabel,
  centerLabel,
  className,
  size = 46,
  strokeWidth = 4.5,
  tone = 'primary',
  value,
}: RingProgressProps) {
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const hasValue = value !== null && value !== undefined && Number.isFinite(value);
  const clamped = hasValue ? clampUnit(value) : 0;
  const offset = circumference * (1 - clamped);
  const strokeVar = tone === 'success' ? 'var(--chart-2)' : 'var(--chart-1)';

  return (
    <div
      aria-label={ariaLabel}
      aria-valuemax={ariaLabel ? 100 : undefined}
      aria-valuemin={ariaLabel ? 0 : undefined}
      aria-valuenow={ariaLabel && hasValue ? Math.round(clamped * 100) : undefined}
      className={cn('relative inline-flex shrink-0 items-center justify-center', className)}
      role={ariaLabel ? 'progressbar' : undefined}
      style={{ width: size, height: size }}
    >
      <svg
        aria-hidden="true"
        className="-rotate-90"
        height={size}
        viewBox={`0 0 ${size} ${size}`}
        width={size}
      >
        <circle
          cx={size / 2}
          cy={size / 2}
          fill="none"
          r={radius}
          stroke="var(--chart-track)"
          strokeWidth={strokeWidth}
        />
        {hasValue && clamped > 0 && (
          <circle
            cx={size / 2}
            cy={size / 2}
            fill="none"
            r={radius}
            stroke={strokeVar}
            strokeDasharray={circumference}
            strokeDashoffset={offset}
            strokeLinecap="round"
            strokeWidth={strokeWidth}
            style={{ transition: 'stroke-dashoffset 240ms cubic-bezier(0.22, 1, 0.36, 1)' }}
          />
        )}
      </svg>
      {centerLabel !== undefined && (
        <span className="absolute inset-0 flex items-center justify-center text-[10.5px] font-semibold tabular-nums text-text-primary">
          {centerLabel}
        </span>
      )}
    </div>
  );
}

type RankedComparisonItem = {
  id: string;
  active?: boolean;
  name: string;
  modeLabel: string;
  sampleLabel: string;
  primaryRate: number | null;
  primaryValueText: string;
  secondaryRate: number | null;
  secondaryValueText: string;
  warnings?: ReadonlyArray<{ label: string; tone: 'warning' | 'destructive' }>;
};

type RankedComparisonListProps = {
  className?: string;
  items: readonly RankedComparisonItem[];
  onSelectItem?: (item: RankedComparisonItem) => void;
  primaryLabel?: string;
  secondaryLabel?: string;
};

/** 双轨横向排位对比列表：直观呈现各平台两项比率指标与有效样本数，可选支持点击联动筛选。 */
function RankedComparisonList({
  className,
  items,
  onSelectItem,
  primaryLabel = '自然提及',
  secondaryLabel = '文章引用',
}: RankedComparisonListProps) {
  return (
    <div className={cn('space-y-4', className)}>
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-text-muted">
        <div className="flex items-center gap-4">
          <span className="inline-flex items-center gap-1.5">
            <span aria-hidden="true" className="inline-block size-2 rounded-[2px] bg-[var(--chart-1)]" />
            {primaryLabel}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span aria-hidden="true" className="inline-block size-2 rounded-[2px] bg-[var(--chart-2)]" />
            {secondaryLabel}
          </span>
        </div>
        {onSelectItem && <span className="text-text-tertiary">点击平台项可联动筛选</span>}
      </div>

      <div className={cn(onSelectItem ? 'space-y-2' : 'divide-y divide-border-subtle/80')}>
        {items.map((item, idx) => {
          const primaryPct = item.primaryRate === null ? 0 : Math.round(clampUnit(item.primaryRate) * 1000) / 10;
          const secondaryPct =
            item.secondaryRate === null ? 0 : Math.round(clampUnit(item.secondaryRate) * 1000) / 10;

          const body = (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex min-w-0 items-center gap-2">
                  <span
                    aria-hidden="true"
                    className={cn(
                      'inline-flex size-6 shrink-0 items-center justify-center rounded-[7px] text-[11px] font-semibold ring-1 ring-inset',
                      idx % 2 === 0
                        ? 'bg-info-surface text-info ring-info-border/70'
                        : 'bg-success-surface text-success ring-success-border/70',
                    )}
                  >
                    {item.name.slice(0, 1)}
                  </span>
                  <strong className="truncate font-semibold text-text-primary">{item.name}</strong>
                  <Badge variant="outline">{item.modeLabel}</Badge>
                  {item.active && (
                    <Badge dot variant="info">
                      筛选中
                    </Badge>
                  )}
                </div>
                <span className="text-[11px] tabular-nums text-text-muted">{item.sampleLabel}</span>
              </div>

              <div className="space-y-2">
                <div className="flex items-center gap-2.5 text-[11.5px]">
                  <span className="w-8 shrink-0 text-text-tertiary">提及</span>
                  <div className="h-2 flex-1 overflow-hidden rounded-full bg-chart-track">
                    {item.primaryRate !== null && (
                      <div
                        className="h-full rounded-full bg-[var(--chart-1)] transition-[width] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)]"
                        style={{ width: `${primaryPct}%` }}
                      />
                    )}
                  </div>
                  <span className="w-26 shrink-0 text-right font-medium tabular-nums text-text-primary">
                    {item.primaryValueText}
                  </span>
                </div>

                <div className="flex items-center gap-2.5 text-[11.5px]">
                  <span className="w-8 shrink-0 text-text-tertiary">引用</span>
                  <div className="h-2 flex-1 overflow-hidden rounded-full bg-chart-track">
                    {item.secondaryRate !== null && (
                      <div
                        className="h-full rounded-full bg-[var(--chart-2)] transition-[width] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)]"
                        style={{ width: `${secondaryPct}%` }}
                      />
                    )}
                  </div>
                  <span className="w-26 shrink-0 text-right font-medium tabular-nums text-text-secondary">
                    {item.secondaryValueText}
                  </span>
                </div>
              </div>

              {item.warnings && item.warnings.length > 0 && (
                <div className="flex flex-wrap gap-1.5 pt-0.5">
                  {item.warnings.map((w) => (
                    <Badge dot key={w.label} variant={w.tone}>
                      {w.label}
                    </Badge>
                  ))}
                </div>
              )}
            </>
          );

          if (onSelectItem) {
            return (
              <button
                aria-pressed={Boolean(item.active)}
                className={cn(
                  'block w-full space-y-2.5 rounded-[var(--radius-control)] border p-3 text-left transition-[background-color,border-color,box-shadow] duration-150 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50',
                  item.active
                    ? 'border-info-border bg-surface-selected/65 shadow-[var(--shadow-panel)]'
                    : 'border-border-subtle/80 bg-surface-panel hover:border-border-default hover:bg-surface-hover/70',
                )}
                key={item.id}
                onClick={() => onSelectItem(item)}
                type="button"
              >
                {body}
              </button>
            );
          }

          return (
            <div className="space-y-2.5 py-3.5 first:pt-0 last:pb-0" key={item.id}>
              {body}
            </div>
          );
        })}
      </div>
    </div>
  );
}

export { RankedComparisonList, RingProgress, Sparkline };
export type {
  RankedComparisonItem,
  RankedComparisonListProps,
  RingProgressProps,
  SparklineProps,
};
