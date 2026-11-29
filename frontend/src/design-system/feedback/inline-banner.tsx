import {
  AlertCircleIcon,
  AlertTriangleIcon,
  CheckCircle2Icon,
  InfoIcon,
} from 'lucide-react';
import type { ReactNode } from 'react';

import { cn } from '@/shared/lib/utils';

type BannerTone = 'info' | 'success' | 'warning' | 'danger' | 'neutral';

type InlineBannerProps = {
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  meta?: ReactNode;
  role?: 'alert' | 'status';
  title?: ReactNode;
  tone?: BannerTone;
};

const toneStyles: Record<BannerTone, { container: string; icon: string; body: string }> = {
  info: {
    container: 'border-info-border/80 bg-info-surface text-text-primary',
    icon: 'text-info',
    body: 'text-text-secondary',
  },
  success: {
    container: 'border-success-border/80 bg-success-surface text-text-primary',
    icon: 'text-success',
    body: 'text-text-secondary',
  },
  warning: {
    container: 'border-warning-border/80 bg-warning-surface text-text-primary',
    icon: 'text-warning',
    body: 'text-text-secondary',
  },
  danger: {
    container: 'border-danger-border/80 bg-danger-surface text-text-primary',
    icon: 'text-danger',
    body: 'text-danger',
  },
  neutral: {
    container: 'border-border-subtle bg-surface-raised text-text-primary',
    icon: 'text-text-tertiary',
    body: 'text-text-secondary',
  },
};

const toneIcons = {
  info: InfoIcon,
  success: CheckCircle2Icon,
  warning: AlertTriangleIcon,
  danger: AlertCircleIcon,
  neutral: InfoIcon,
} as const;

function InlineBanner({
  actions,
  children,
  className,
  meta,
  role,
  title,
  tone = 'info',
}: InlineBannerProps) {
  const Icon = toneIcons[tone];
  const resolvedRole = role ?? (tone === 'danger' || tone === 'warning' ? 'alert' : 'status');

  return (
    <div
      className={cn(
        'flex min-w-0 flex-col gap-2.5 rounded-[var(--radius-control)] border px-4 py-3 text-[13px] leading-relaxed sm:flex-row sm:items-start sm:justify-between',
        toneStyles[tone].container,
        className,
      )}
      data-banner-tone={tone}
      role={resolvedRole}
    >
      <div className="flex min-w-0 flex-1 items-start gap-2.5">
        <Icon aria-hidden="true" className={cn('mt-0.5 size-4 shrink-0', toneStyles[tone].icon)} />
        <div className="min-w-0 flex-1 space-y-1">
          {title && <p className="font-semibold text-text-primary">{title}</p>}
          <div className={cn('min-w-0 break-words', toneStyles[tone].body)}>{children}</div>
          {meta && <div className="break-all text-xs text-text-tertiary">{meta}</div>}
        </div>
      </div>
      {actions && (
        <div className="flex shrink-0 flex-wrap items-center gap-2 sm:pl-2">
          {actions}
        </div>
      )}
    </div>
  );
}

export { InlineBanner };
export type { BannerTone, InlineBannerProps };
