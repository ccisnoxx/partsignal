import { ArrowDownRightIcon, ArrowUpRightIcon, MinusIcon } from 'lucide-react';
import { useId, useState } from 'react';

import { cn } from '@/shared/lib/utils';

function clampRatio(value: number) {
  return Math.min(1, Math.max(0, value));
}

function formatPercent(rate: number | null | undefined): string {
  if (rate === null || rate === undefined) return '暂无样本';
  return `${(rate * 100).toFixed(1)}%`;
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
          'inline-flex items-center gap-1 rounded-[5px] border border-border-subtle bg-surface-raised px-2 py-0.5 text-xs font-medium text-text-secondary tabular-nums',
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
        'inline-flex items-center gap-1 rounded-[5px] border px-2 py-0.5 text-xs font-medium tabular-nums',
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
          <span className="tabular-nums text-text-secondary">{previousLabel}</span>
        </div>
        <div className="h-2 w-full overflow-hidden rounded-full bg-chart-track">
          {previous !== null && (
            <div
              className="h-full rounded-full bg-border-strong transition-[width] duration-200 ease-out"
              style={{ width: `${prevWidth}%` }}
            />
          )}
        </div>
      </div>
      <div className="space-y-1">
        <div className="flex items-center justify-between gap-2 text-xs">
          <span className="font-medium text-text-primary">当期</span>
          <span className="font-semibold tabular-nums text-text-primary">{currentLabel}</span>
        </div>
        <div className="h-2 w-full overflow-hidden rounded-full bg-chart-track">
          {current !== null && (
            <div
              className="h-full rounded-full bg-primary transition-[width] duration-200 ease-out"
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
      className={cn('h-1.5 w-full overflow-hidden rounded-full bg-chart-track', className)}
      role={label ? 'progressbar' : undefined}
    >
      {value !== null && (
        <div
          className={cn('h-full rounded-full transition-[width] duration-200 ease-out', barToneClasses[tone])}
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
        <span className="font-semibold tabular-nums text-text-primary">{valueLabel}</span>
      </div>
      <div
        aria-label={label}
        aria-valuemax={100}
        aria-valuemin={0}
        aria-valuenow={value === null ? undefined : Math.round(percent)}
        className="relative h-2 w-full overflow-visible rounded-full bg-chart-track"
        role="progressbar"
      >
        {value !== null && (
          <div
            className={cn(
              'h-full rounded-full transition-[width] duration-200 ease-out',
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
  const gradientId = useId();
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null);

  const width = 580;
  const height = 240;
  const left = 42;
  const right = 562;
  const top = 20;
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
  const activePoint = hoveredIndex !== null ? points[hoveredIndex] : null;
  const activeX = hoveredIndex !== null ? xForIndex(hoveredIndex) : null;
  const hitWidth = points.length <= 1 ? spanX : Math.max(18, spanX / Math.max(1, points.length - 1));

  return (
    <div className={cn('space-y-3', className)}>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 text-xs">
        <div className="flex flex-wrap items-center gap-4 text-text-muted">
          <span className="inline-flex items-center gap-1.5">
            <span aria-hidden="true" className="inline-block h-[3px] w-3.5 rounded-full bg-[var(--chart-1)]" />
            <span>{primaryLabel}</span>
          </span>
          {secondaryLabel && (
            <span className="inline-flex items-center gap-1.5">
              <span
                aria-hidden="true"
                className="inline-block h-0 w-3.5 border-t-2 border-dashed border-[var(--chart-2)]"
              />
              <span>{secondaryLabel}</span>
            </span>
          )}
        </div>

        <div
          aria-live="polite"
          className="min-h-5 text-xs tabular-nums text-text-secondary"
        >
          {activePoint ? (
            <span className="inline-flex flex-wrap items-center gap-x-3 gap-y-0.5 rounded-[5px] border border-border-subtle bg-surface-raised px-2.5 py-0.5">
              <strong className="font-semibold text-text-primary">{activePoint.label}</strong>
              <span>
                <span className="text-text-tertiary">{primaryLabel} </span>
                <strong className="font-semibold text-primary">
                  {formatPercent(activePoint.primaryRate)}
                </strong>
                {activePoint.primaryDetail && (
                  <span className="ml-1 text-text-tertiary">({activePoint.primaryDetail})</span>
                )}
              </span>
              {secondaryLabel && (
                <span>
                  <span className="text-text-tertiary">{secondaryLabel} </span>
                  <strong className="font-semibold text-success">
                    {formatPercent(activePoint.secondaryRate)}
                  </strong>
                  {activePoint.secondaryDetail && (
                    <span className="ml-1 text-text-tertiary">({activePoint.secondaryDetail})</span>
                  )}
                </span>
              )}
            </span>
          ) : (
            <span className="text-[11px] text-text-tertiary">悬停或聚焦时间点查看样本明细</span>
          )}
        </div>
      </div>

      <svg
        aria-label={ariaLabel}
        className="block h-auto w-full overflow-visible select-none"
        onMouseLeave={() => setHoveredIndex(null)}
        role="img"
        viewBox={`0 0 ${width} ${height}`}
      >
        <defs>
          <linearGradient id={gradientId} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor="var(--chart-1)" stopOpacity="0.16" />
            <stop offset="100%" stopColor="var(--chart-1)" stopOpacity="0" />
          </linearGradient>
        </defs>

        {[0, 0.25, 0.5, 0.75, 1].map((tick) => {
          const y = yForRate(tick);
          return (
            <g key={tick}>
              <line
                stroke="var(--chart-grid)"
                strokeDasharray={tick === 0 ? undefined : '2 3'}
                strokeWidth="1"
                x1={left}
                x2={right}
                y1={y}
                y2={y}
              />
              <text
                fill="var(--text-tertiary)"
                fontSize="10.5"
                textAnchor="end"
                x={left - 8}
                y={y + 3.5}
              >
                {Math.round(tick * 100)}%
              </text>
            </g>
          );
        })}

        {activeX !== null && (
          <line
            stroke="var(--border-strong)"
            strokeDasharray="3 3"
            strokeWidth="1"
            x1={activeX}
            x2={activeX}
            y1={top}
            y2={bottom}
          />
        )}

        {primarySegments.map((seg, idx) => {
          if (seg.length < 2) return null;
          const linePath = seg
            .map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`)
            .join(' ');
          const areaPath = `${linePath} L${seg[seg.length - 1]!.x.toFixed(1)},${bottom} L${seg[0]!.x.toFixed(1)},${bottom} Z`;
          return (
            <g key={`p-${idx}`}>
              <path d={areaPath} fill={`url(#${gradientId})`} />
              <path
                d={linePath}
                fill="none"
                stroke="var(--chart-1)"
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth="2.2"
              />
            </g>
          );
        })}

        {secondarySegments.map((seg, idx) => {
          if (seg.length < 2) return null;
          const linePath = seg
            .map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`)
            .join(' ');
          return (
            <path
              d={linePath}
              fill="none"
              key={`s-${idx}`}
              stroke="var(--chart-2)"
              strokeDasharray="5 4"
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth="1.9"
            />
          );
        })}

        {primaryCoords.map((c, idx) => {
          const isActive = hoveredIndex === idx;
          const secondaryY = secondaryCoords[idx]?.y;
          return (
            <g key={`pt-${c.point.key}`}>
              {c.y !== null && (
                <>
                  {isActive && (
                    <circle
                      cx={c.x}
                      cy={c.y}
                      fill="var(--chart-1)"
                      opacity="0.18"
                      r="9"
                    />
                  )}
                  <circle
                    cx={c.x}
                    cy={c.y}
                    fill="var(--surface-panel)"
                    r={isActive ? '5' : '3.6'}
                    stroke="var(--chart-1)"
                    strokeWidth="2"
                  >
                    <title>
                      {`${c.point.label} · ${primaryLabel}：${formatPercent(c.point.primaryRate)}${c.point.primaryDetail ? `（${c.point.primaryDetail}）` : ''}`}
                    </title>
                  </circle>
                </>
              )}

              {secondaryY !== null && secondaryY !== undefined && (
                <circle
                  cx={c.x}
                  cy={secondaryY}
                  fill="var(--surface-panel)"
                  r={isActive ? '4.2' : '3'}
                  stroke="var(--chart-2)"
                  strokeWidth="1.8"
                >
                  <title>
                    {`${c.point.label} · ${secondaryLabel ?? '次指标'}：${formatPercent(c.point.secondaryRate)}${c.point.secondaryDetail ? `（${c.point.secondaryDetail}）` : ''}`}
                  </title>
                </circle>
              )}

              {(idx % labelStep === 0 || idx === points.length - 1) && (
                <text
                  fill={isActive ? 'var(--text-primary)' : 'var(--text-tertiary)'}
                  fontSize="10.5"
                  fontWeight={isActive ? '600' : '400'}
                  textAnchor="middle"
                  x={c.x}
                  y={bottom + 20}
                >
                  {c.point.label}
                </text>
              )}

              <rect
                className="cursor-crosshair outline-none"
                fill="transparent"
                height={bottom - top + 12}
                onBlur={() => setHoveredIndex((prev) => (prev === idx ? null : prev))}
                onFocus={() => setHoveredIndex(idx)}
                onMouseEnter={() => setHoveredIndex(idx)}
                tabIndex={0}
                width={hitWidth}
                x={Math.max(left, c.x - hitWidth / 2)}
                y={top - 6}
              >
                <title>
                  {`${c.point.label} · ${primaryLabel}：${formatPercent(c.point.primaryRate)}`}
                </title>
              </rect>
            </g>
          );
        })}

        {xAxisCaption && (
          <text
            fill="var(--text-tertiary)"
            fontSize="10.5"
            textAnchor="middle"
            x={(left + right) / 2}
            y={height - 3}
          >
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
