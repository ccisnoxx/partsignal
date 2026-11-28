import { ArrowDownRightIcon, ArrowUpRightIcon, MinusIcon } from 'lucide-react';

import { cn } from '@/shared/lib/utils';

function clampRatio(value: number) {
  return Math.min(1, Math.max(0, value));
}

type DeltaIndicatorProps = {
  changePoints: number | null;
  className?: string;
  formattedDelta: string;
  invertTone?: boolean;
};

function DeltaIndicator({
  changePoints,
  className,
  formattedDelta,
  invertTone = false,
}: DeltaIndicatorProps) {
  if (changePoints === null) {
    return (
      <span
        className={cn(
          'inline-flex items-center gap-1 rounded-full border border-border-subtle bg-surface-raised px-2 py-0.5 text-xs font-medium text-text-secondary tabular-nums',
          className,
        )}
      >
        <MinusIcon aria-hidden="true" className="size-3" />
        <span>{formattedDelta}</span>
      </span>
    );
  }

  const positive = changePoints > 0;
  const zero = changePoints === 0;
  const good = zero ? null : invertTone ? !positive : positive;
  const Icon = zero ? MinusIcon : positive ? ArrowUpRightIcon : ArrowDownRightIcon;
  const toneClass = good === null
    ? 'border-border-subtle bg-surface-raised text-text-secondary'
    : good
      ? 'border-success-border bg-success-surface text-success'
      : 'border-danger-border bg-danger-surface text-danger';

  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-medium tabular-nums',
        toneClass,
        className,
      )}
    >
      <Icon aria-hidden="true" className="size-3" />
      <span>{formattedDelta}</span>
    </span>
  );
}

type ComparisonBarProps = {
  className?: string;
  current: number | null;
  currentLabel: string;
  previous: number | null;
  previousLabel: string;
};

function ComparisonBar({
  className,
  current,
  currentLabel,
  previous,
  previousLabel,
}: ComparisonBarProps) {
  const prevWidth = previous === null ? 0 : clampRatio(previous) * 100;
  const currWidth = current === null ? 0 : clampRatio(current) * 100;

  return (
    <div className={cn('space-y-2', className)}>
      <div className="space-y-1">
        <div className="flex items-center justify-between gap-2 text-xs">
          <span className="text-text-secondary">前期</span>
          <span className="font-mono tabular-nums text-text-secondary">{previousLabel}</span>
        </div>
        <div className="h-2 w-full overflow-hidden rounded-full bg-surface-raised">
          {previous !== null && (
            <div
              className="h-full rounded-full bg-border-strong transition-all"
              style={{ width: `${prevWidth}%` }}
            />
          )}
        </div>
      </div>
      <div className="space-y-1">
        <div className="flex items-center justify-between gap-2 text-xs">
          <span className="font-medium text-text-primary">当期</span>
          <span className="font-mono font-semibold tabular-nums text-text-primary">{currentLabel}</span>
        </div>
        <div className="h-2 w-full overflow-hidden rounded-full bg-surface-raised">
          {current !== null && (
            <div
              className="h-full rounded-full bg-primary transition-all"
              style={{ width: `${currWidth}%` }}
            />
          )}
        </div>
      </div>
    </div>
  );
}

type ShareBarProps = {
  className?: string;
  label?: string;
  tone?: 'primary' | 'success' | 'warning' | 'danger' | 'info';
  value: number | null;
};

const barToneClasses = {
  primary: 'bg-primary',
  success: 'bg-success',
  warning: 'bg-warning',
  danger: 'bg-danger',
  info: 'bg-info',
} as const;

function ShareBar({ className, label, tone = 'primary', value }: ShareBarProps) {
  const percent = value === null ? 0 : Math.round(clampRatio(value) * 1000) / 10;

  return (
    <div
      aria-label={label}
      aria-valuemax={100}
      aria-valuemin={0}
      aria-valuenow={value === null ? undefined : Math.round(percent)}
      className={cn('h-1.5 w-full overflow-hidden rounded-full bg-surface-raised', className)}
      role={label ? 'progressbar' : undefined}
    >
      {value !== null && (
        <div
          className={cn('h-full rounded-full transition-all', barToneClasses[tone])}
          style={{ width: `${percent}%` }}
        />
      )}
    </div>
  );
}

type CoverageProgressProps = {
  className?: string;
  label: string;
  targetRate: number | null;
  value: number | null;
  valueLabel: string;
};

function CoverageProgress({
  className,
  label,
  targetRate,
  value,
  valueLabel,
}: CoverageProgressProps) {
  const percent = value === null ? 0 : clampRatio(value) * 100;
  const targetPercent = targetRate === null ? null : clampRatio(targetRate) * 100;
  const reached = value !== null && targetRate !== null && value >= targetRate;

  return (
    <div className={cn('space-y-1', className)}>
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="text-text-secondary">{label}</span>
        <span className="font-mono font-semibold tabular-nums text-text-primary">{valueLabel}</span>
      </div>
      <div
        aria-label={label}
        aria-valuemax={100}
        aria-valuemin={0}
        aria-valuenow={value === null ? undefined : Math.round(percent)}
        className="relative h-2 w-full overflow-visible rounded-full bg-[#eaf0f7]"
        role="progressbar"
      >
        {value !== null && (
          <div
            className={cn(
              'h-full rounded-full transition-all',
              reached ? 'bg-success' : 'bg-primary',
            )}
            style={{ width: `${percent}%` }}
          />
        )}
        {targetPercent !== null && (
          <span
            aria-hidden="true"
            className="absolute -top-0.5 bottom-[-2px] w-0.5 rounded-full bg-text-primary/70"
            style={{ left: `${targetPercent}%` }}
          />
        )}
      </div>
    </div>
  );
}

type TrendBucketPoint = {
  key: string;
  label: string;
  primaryRate: number | null;
  primaryDetail?: string;
  secondaryRate?: number | null;
  secondaryDetail?: string;
};

type TrendLineChartProps = {
  ariaLabel: string;
  className?: string;
  points: readonly TrendBucketPoint[];
  primaryLabel: string;
  secondaryLabel?: string;
  xAxisCaption?: string;
};

function buildSegmentedPaths(coords: Array<{ x: number; y: number | null }>) {
  const segments: Array<Array<{ x: number; y: number }>> = [];
  let current: Array<{ x: number; y: number }> = [];
  for (const pt of coords) {
    if (pt.y === null) {
      if (current.length > 0) {
        segments.push(current);
        current = [];
      }
    } else {
      current.push({ x: pt.x, y: pt.y });
    }
  }
  if (current.length > 0) segments.push(current);
  return segments;
}

function TrendLineChart({
  ariaLabel,
  className,
  points,
  primaryLabel,
  secondaryLabel,
  xAxisCaption,
}: TrendLineChartProps) {
  const width = 580;
  const height = 240;
  const left = 42;
  const right = 560;
  const top = 24;
  const bottom = 196;
  const spanX = Math.max(1, right - left);
  const spanY = bottom - top;

  const yForRate = (rate: number) => bottom - clampRatio(rate) * spanY;
  const xForIndex = (index: number) =>
    points.length <= 1 ? (left + right) / 2 : left + (index / (points.length - 1)) * spanX;

  const primaryCoords = points.map((pt, i) => ({
    x: xForIndex(i),
    y: pt.primaryRate === null ? null : yForRate(pt.primaryRate),
    point: pt,
  }));
  const secondaryCoords = points.map((pt, i) => ({
    x: xForIndex(i),
    y: pt.secondaryRate === null || pt.secondaryRate === undefined ? null : yForRate(pt.secondaryRate),
    point: pt,
  }));

  const primarySegments = buildSegmentedPaths(primaryCoords);
  const secondarySegments = buildSegmentedPaths(secondaryCoords);

  const labelStep = points.length > 10 ? Math.ceil(points.length / 7) : 1;

  return (
    <div className={cn('space-y-3', className)}>
      <div className="flex flex-wrap items-center gap-5 text-[11px] text-text-muted">
        <span className="inline-flex items-center gap-1.5">
          <span aria-hidden="true" className="inline-block size-2 rounded-[2px] bg-[var(--chart-1)]" />
          <span>{primaryLabel}</span>
        </span>
        {secondaryLabel && (
          <span className="inline-flex items-center gap-1.5">
            <span aria-hidden="true" className="inline-block size-2 rounded-[2px] bg-[var(--chart-2)]" />
            <span>{secondaryLabel}（虚线）</span>
          </span>
        )}
      </div>
      <svg
        aria-label={ariaLabel}
        className="block h-auto w-full overflow-visible"
        role="img"
        viewBox={`0 0 ${width} ${height}`}
      >
        <defs>
          <linearGradient id="ps-trend-area-primary" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor="var(--chart-1)" stopOpacity="0.14" />
            <stop offset="100%" stopColor="var(--chart-1)" stopOpacity="0" />
          </linearGradient>
        </defs>
        {[0, 0.25, 0.5, 0.75, 1].map((tick) => {
          const y = yForRate(tick);
          return (
            <g key={tick}>
              <line stroke="#e9eef5" strokeWidth="1" x1={left} x2={right} y1={y} y2={y} />
              <text fill="#5f7187" fontSize="10" textAnchor="end" x={left - 8} y={y + 3.5}>
                {Math.round(tick * 100)}%
              </text>
            </g>
          );
        })}

        {primarySegments.map((seg, idx) => {
          if (seg.length < 2) return null;
          const linePath = seg.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
          const areaPath = `${linePath} L${seg[seg.length - 1]!.x.toFixed(1)},${bottom} L${seg[0]!.x.toFixed(1)},${bottom} Z`;
          return (
            <g key={`p-${idx}`}>
              <path d={areaPath} fill="url(#ps-trend-area-primary)" />
              <path d={linePath} fill="none" stroke="var(--chart-1)" strokeWidth="2.4" />
            </g>
          );
        })}

        {secondarySegments.map((seg, idx) => {
          if (seg.length < 2) return null;
          const linePath = seg.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
          return (
            <path
              d={linePath}
              fill="none"
              key={`s-${idx}`}
              stroke="var(--chart-2)"
              strokeDasharray="5 4"
              strokeWidth="2"
            />
          );
        })}

        {primaryCoords.map((c, idx) => (
          <g key={`pt-${c.point.key}`}>
            {c.y !== null && (
              <circle
                cx={c.x}
                cy={c.y}
                fill="#ffffff"
                r="4"
                stroke="var(--chart-1)"
                strokeWidth="2"
              >
                <title>
                  {`${c.point.label} · ${primaryLabel}：${Math.round((c.point.primaryRate ?? 0) * 1000) / 10}%${c.point.primaryDetail ? `（${c.point.primaryDetail}）` : ''}`}
                </title>
              </circle>
            )}
            {secondaryCoords[idx]?.y !== null && secondaryCoords[idx]?.y !== undefined && (
              <circle
                cx={c.x}
                cy={secondaryCoords[idx].y}
                fill="#ffffff"
                r="3.2"
                stroke="var(--chart-2)"
                strokeWidth="1.8"
              >
                <title>
                  {`${c.point.label} · ${secondaryLabel ?? '次指标'}：${Math.round((c.point.secondaryRate ?? 0) * 1000) / 10}%${c.point.secondaryDetail ? `（${c.point.secondaryDetail}）` : ''}`}
                </title>
              </circle>
            )}
            {(idx % labelStep === 0 || idx === points.length - 1) && (
              <text fill="#5f7187" fontSize="10" textAnchor="middle" x={c.x} y={bottom + 20}>
                {c.point.label}
              </text>
            )}
          </g>
        ))}

        {xAxisCaption && (
          <text fill="#63758b" fontSize="10" textAnchor="middle" x={(left + right) / 2} y={height - 4}>
            {xAxisCaption}
          </text>
        )}
      </svg>
    </div>
  );
}

export { ComparisonBar, CoverageProgress, DeltaIndicator, ShareBar, TrendLineChart };
export type {
  ComparisonBarProps,
  CoverageProgressProps,
  DeltaIndicatorProps,
  ShareBarProps,
  TrendBucketPoint,
  TrendLineChartProps,
};
