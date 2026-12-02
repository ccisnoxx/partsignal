import { ArrowDownRightIcon, ArrowUpRightIcon, MinusIcon } from 'lucide-react';
import { useId, useRef, useState } from 'react';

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
  hoveredIndex?: number | null;
  onHoveredIndexChange?: (index: number | null) => void;
  onPinnedIndexChange?: (index: number | null) => void;
  pinnedIndex?: number | null;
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

/** 构造单调防过冲的平滑曲线路径，确保不会超出 [minY, maxY] 有效边界。 */
function buildClampedSmoothPath(
  seg: readonly { x: number; y: number }[],
  minY: number,
  maxY: number,
): string {
  if (seg.length === 0) return '';
  if (seg.length === 1) return `M${seg[0]!.x.toFixed(1)},${seg[0]!.y.toFixed(1)}`;
  if (seg.length === 2) {
    return `M${seg[0]!.x.toFixed(1)},${seg[0]!.y.toFixed(1)} L${seg[1]!.x.toFixed(1)},${seg[1]!.y.toFixed(1)}`;
  }

  const clampY = (y: number) => Math.min(maxY, Math.max(minY, y));
  let path = `M${seg[0]!.x.toFixed(1)},${seg[0]!.y.toFixed(1)}`;
  for (let i = 0; i < seg.length - 1; i += 1) {
    const p0 = seg[Math.max(0, i - 1)]!;
    const p1 = seg[i]!;
    const p2 = seg[i + 1]!;
    const p3 = seg[Math.min(seg.length - 1, i + 2)]!;
    const cp1x = p1.x + (p2.x - p0.x) / 6;
    const cp1y = clampY(p1.y + (p2.y - p0.y) / 6);
    const cp2x = p2.x - (p3.x - p1.x) / 6;
    const cp2y = clampY(p2.y - (p3.y - p1.y) / 6);
    path += ` C${cp1x.toFixed(1)},${cp1y.toFixed(1)} ${cp2x.toFixed(1)},${cp2y.toFixed(1)} ${p2.x.toFixed(1)},${p2.y.toFixed(1)}`;
  }
  return path;
}

function TrendLineChart({
  ariaLabel,
  className,
  hoveredIndex: controlledHoveredIndex,
  onHoveredIndexChange,
  onPinnedIndexChange,
  pinnedIndex: controlledPinnedIndex,
  points,
  primaryLabel,
  secondaryLabel,
  xAxisCaption,
}: TrendLineChartProps) {
  const gradientId = useId();
  const [internalHoveredIndex, setInternalHoveredIndex] = useState<number | null>(null);
  const [internalPinnedIndex, setInternalPinnedIndex] = useState<number | null>(null);
  const [showPrimary, setShowPrimary] = useState(true);
  const [showSecondary, setShowSecondary] = useState(true);
  const hitRefs = useRef<Array<SVGRectElement | null>>([]);

  const hoveredIndex =
    controlledHoveredIndex !== undefined ? controlledHoveredIndex : internalHoveredIndex;
  const pinnedIndex =
    controlledPinnedIndex !== undefined ? controlledPinnedIndex : internalPinnedIndex;

  function setHoveredIndex(
    next: number | null | ((prev: number | null) => number | null),
  ) {
    const resolved = typeof next === 'function' ? next(hoveredIndex) : next;
    if (controlledHoveredIndex === undefined) setInternalHoveredIndex(resolved);
    onHoveredIndexChange?.(resolved);
  }

  function setPinnedIndex(
    next: number | null | ((prev: number | null) => number | null),
  ) {
    const resolved = typeof next === 'function' ? next(pinnedIndex) : next;
    if (controlledPinnedIndex === undefined) setInternalPinnedIndex(resolved);
    onPinnedIndexChange?.(resolved);
  }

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
  const safePinnedIndex = pinnedIndex !== null && pinnedIndex < points.length ? pinnedIndex : null;
  const activeIndex = hoveredIndex ?? safePinnedIndex;
  const isPinnedActive = hoveredIndex === null && safePinnedIndex !== null;
  const activePoint = activeIndex !== null ? points[activeIndex] : null;
  const activeX = activeIndex !== null ? xForIndex(activeIndex) : null;
  const hitWidth = points.length <= 1 ? spanX : Math.max(18, spanX / Math.max(1, points.length - 1));
  const rawXPct = activeX !== null ? (activeX / width) * 100 : 50;
  const tooltipOnLeft = rawXPct > 56;

  function togglePrimarySeries() {
    if (showPrimary && (!secondaryLabel || !showSecondary)) return;
    setShowPrimary((prev) => !prev);
  }

  function toggleSecondarySeries() {
    if (showSecondary && !showPrimary) return;
    setShowSecondary((prev) => !prev);
  }

  function focusBucket(nextIdx: number) {
    const bounded = Math.min(points.length - 1, Math.max(0, nextIdx));
    hitRefs.current[bounded]?.focus();
    setHoveredIndex(bounded);
  }

  return (
    <div className={cn('space-y-3', className)}>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 text-xs">
        <div className="flex flex-wrap items-center gap-2 text-text-muted">
          <button
            aria-pressed={showPrimary}
            className={cn(
              'inline-flex items-center gap-1.5 rounded-[6px] border px-2 py-0.5 font-medium transition-[color,background-color,border-color,opacity] duration-150 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50',
              showPrimary
                ? 'border-border-subtle bg-surface-raised/75 text-text-secondary hover:border-border-default hover:text-text-primary'
                : 'border-transparent bg-transparent text-text-tertiary opacity-55 hover:opacity-85',
            )}
            onClick={togglePrimarySeries}
            title={showPrimary ? '点击隐藏或单独聚焦次曲线' : '点击重新显示此曲线'}
            type="button"
          >
            <span aria-hidden="true" className="inline-block h-[3px] w-3.5 rounded-full bg-[var(--chart-1)]" />
            <span>{primaryLabel}</span>
          </button>
          {secondaryLabel && (
            <button
              aria-pressed={showSecondary}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-[6px] border px-2 py-0.5 font-medium transition-[color,background-color,border-color,opacity] duration-150 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50',
                showSecondary
                  ? 'border-border-subtle bg-surface-raised/75 text-text-secondary hover:border-border-default hover:text-text-primary'
                  : 'border-transparent bg-transparent text-text-tertiary opacity-55 hover:opacity-85',
              )}
              onClick={toggleSecondarySeries}
              title={showSecondary ? '点击隐藏或单独聚焦主曲线' : '点击重新显示此曲线'}
              type="button"
            >
              <span
                aria-hidden="true"
                className="inline-block h-0 w-3.5 border-t-2 border-dashed border-[var(--chart-2)]"
              />
              <span>{secondaryLabel}</span>
            </button>
          )}
        </div>

        <span aria-live="polite" className="text-[11px] tabular-nums text-text-tertiary">
          {activePoint
            ? `${activePoint.label} · ${primaryLabel} ${formatPercent(activePoint.primaryRate)}${secondaryLabel ? ` · ${secondaryLabel} ${formatPercent(activePoint.secondaryRate)}` : ''}`
            : '悬停查看明细 · 点击节点可锁定对比'}
        </span>
      </div>

      <div className="relative">
        {activePoint && (
          <div
            aria-hidden="true"
            className={cn(
              'pointer-events-none absolute top-2 z-10 w-max max-w-[20rem] rounded-[var(--radius-control)] border border-border-subtle bg-surface-overlay/96 px-3 py-2 text-xs shadow-[var(--shadow-raised)] backdrop-blur-sm transition-[left,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)]',
              tooltipOnLeft ? '-translate-x-[calc(100%+12px)]' : 'translate-x-3',
            )}
            style={{ left: `${rawXPct}%` }}
          >
            <div className="mb-1.5 flex items-center justify-between gap-4 border-b border-border-subtle/80 pb-1">
              <span className="font-mono font-semibold text-text-primary">{activePoint.label}</span>
              <span className="text-[10.5px] text-text-tertiary">
                {isPinnedActive || safePinnedIndex === activeIndex ? '已锁定 · Esc 取消' : '样本读数'}
              </span>
            </div>
            <div className="space-y-1 tabular-nums">
              {showPrimary && (
                <div className="flex items-center justify-between gap-4 whitespace-nowrap">
                  <span className="inline-flex items-center gap-1.5 text-text-secondary">
                    <span className="size-1.5 shrink-0 rounded-full bg-[var(--chart-1)]" />
                    {primaryLabel}
                  </span>
                  <span className="font-semibold text-text-primary">
                    {formatPercent(activePoint.primaryRate)}
                    {activePoint.primaryDetail && (
                      <span className="ml-1 font-normal text-text-tertiary">({activePoint.primaryDetail})</span>
                    )}
                  </span>
                </div>
              )}
              {secondaryLabel && showSecondary && (
                <div className="flex items-center justify-between gap-4 whitespace-nowrap">
                  <span className="inline-flex items-center gap-1.5 text-text-secondary">
                    <span className="size-1.5 shrink-0 rounded-full bg-[var(--chart-2)]" />
                    {secondaryLabel}
                  </span>
                  <span className="font-semibold text-success">
                    {formatPercent(activePoint.secondaryRate)}
                    {activePoint.secondaryDetail && (
                      <span className="ml-1 font-normal text-text-tertiary">({activePoint.secondaryDetail})</span>
                    )}
                  </span>
                </div>
              )}
            </div>
          </div>
        )}

      <svg
        aria-label={ariaLabel}
        className="block h-auto w-full overflow-visible select-none"
        onMouseLeave={() => setHoveredIndex(null)}
        role="img"
        viewBox={`0 0 ${width} ${height}`}
      >
        <defs>
          <linearGradient id={gradientId} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor="var(--chart-1)" stopOpacity="0.18" />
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
            stroke="var(--chart-1)"
            strokeDasharray={safePinnedIndex === activeIndex ? undefined : '3 3'}
            strokeOpacity={safePinnedIndex === activeIndex ? '0.65' : '0.45'}
            strokeWidth="1.25"
            x1={activeX}
            x2={activeX}
            y1={top}
            y2={bottom}
          />
        )}

        {showPrimary && primarySegments.map((seg, idx) => {
          if (seg.length < 2) return null;
          const linePath = buildClampedSmoothPath(seg, top, bottom);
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
                strokeWidth="2.25"
              />
            </g>
          );
        })}

        {showSecondary && secondarySegments.map((seg, idx) => {
          if (seg.length < 2) return null;
          const linePath = buildClampedSmoothPath(seg, top, bottom);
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
          const isActive = activeIndex === idx;
          const secondaryY = secondaryCoords[idx]?.y;
          return (
            <g key={`pt-${c.point.key}`}>
              {showPrimary && c.y !== null && (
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

              {showSecondary && secondaryY !== null && secondaryY !== undefined && (
                <>
                  {isActive && !showPrimary && (
                    <circle
                      cx={c.x}
                      cy={secondaryY}
                      fill="var(--chart-2)"
                      opacity="0.18"
                      r="9"
                    />
                  )}
                  <circle
                    cx={c.x}
                    cy={secondaryY}
                    fill="var(--surface-panel)"
                    r={isActive ? '4.4' : '3'}
                    stroke="var(--chart-2)"
                    strokeWidth="1.8"
                  >
                    <title>
                      {`${c.point.label} · ${secondaryLabel ?? '次指标'}：${formatPercent(c.point.secondaryRate)}${c.point.secondaryDetail ? `（${c.point.secondaryDetail}）` : ''}`}
                    </title>
                  </circle>
                </>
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
                className="cursor-pointer outline-none"
                fill="transparent"
                height={bottom - top + 12}
                onBlur={() => setHoveredIndex((prev) => (prev === idx ? null : prev))}
                onClick={() => setPinnedIndex((prev) => (prev === idx ? null : idx))}
                onFocus={() => setHoveredIndex(idx)}
                onKeyDown={(event) => {
                  if (event.key === 'ArrowRight') {
                    event.preventDefault();
                    focusBucket(idx + 1);
                  } else if (event.key === 'ArrowLeft') {
                    event.preventDefault();
                    focusBucket(idx - 1);
                  } else if (event.key === 'Home') {
                    event.preventDefault();
                    focusBucket(0);
                  } else if (event.key === 'End') {
                    event.preventDefault();
                    focusBucket(points.length - 1);
                  } else if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    setPinnedIndex((prev) => (prev === idx ? null : idx));
                  } else if (event.key === 'Escape') {
                    setPinnedIndex(null);
                    setHoveredIndex(null);
                  }
                }}
                onMouseEnter={() => setHoveredIndex(idx)}
                ref={(el) => {
                  hitRefs.current[idx] = el;
                }}
                tabIndex={0}
                width={hitWidth}
                x={Math.max(left, c.x - hitWidth / 2)}
                y={top - 6}
              >
                <title>
                  {`${c.point.label} · ${primaryLabel}：${formatPercent(c.point.primaryRate)}（点击可锁定读数）`}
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
    </div>
  );
}

export { RankedComparisonList, RingProgress, Sparkline } from './precision-charts';
export type {
  RankedComparisonItem,
  RankedComparisonListProps,
  RingProgressProps,
  SparklineProps,
} from './precision-charts';
export { ComparisonBar, CoverageProgress, DeltaIndicator, ShareBar, TrendLineChart };
export type {
  ComparisonBarProps,
  CoverageProgressProps,
  DeltaIndicatorProps,
  ShareBarProps,
  TrendBucketPoint,
  TrendLineChartProps,
};
