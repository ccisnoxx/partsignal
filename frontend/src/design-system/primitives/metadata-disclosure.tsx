import { CheckIcon, ChevronRightIcon, CopyIcon } from 'lucide-react';
import { useState, type ReactNode } from 'react';

import { cn } from '@/shared/lib/utils';

type MetadataDisclosureProps = {
  children: ReactNode;
  className?: string;
  defaultOpen?: boolean;
  id?: string;
  summary: ReactNode;
  summaryMeta?: ReactNode;
};

function MetadataDisclosure({
  children,
  className,
  defaultOpen = false,
  id,
  summary,
  summaryMeta,
}: MetadataDisclosureProps) {
  return (
    <details
      className={cn(
        'group/disclosure min-w-0 rounded-[var(--radius-control)] border border-border-subtle bg-surface-raised/65 text-xs',
        className,
      )}
      id={id}
      open={defaultOpen}
    >
      <summary className="flex min-w-0 cursor-pointer list-none items-center gap-1.5 break-words rounded-[var(--radius-control)] px-2.5 py-1.5 font-medium text-text-secondary transition-colors select-none hover:bg-surface-raised hover:text-text-primary focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 [&::-webkit-details-marker]:hidden">
        <ChevronRightIcon
          aria-hidden="true"
          className="size-3.5 shrink-0 text-text-muted transition-transform duration-150 group-open/disclosure:rotate-90"
        />
        {summaryMeta ? (
          <>
            <span className="min-w-0 truncate">{summary}</span>
            <span className="ml-auto shrink-0 text-text-tertiary">{summaryMeta}</span>
          </>
        ) : (
          summary
        )}
      </summary>
      <div className="min-w-0 border-t border-border-subtle px-2.5 py-2 text-text-secondary">
        {children}
      </div>
    </details>
  );
}

type MetadataEntry = {
  copyText?: string;
  copyable?: boolean;
  label: string;
  mono?: boolean;
  value: ReactNode;
};

function CopyMetadataButton({ label, text }: { label: string; text: string }) {
  const [copied, setCopied] = useState(false);

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  }

  return (
    <button
      aria-label={copied ? `已复制${label}` : `复制${label}`}
      className="inline-flex size-5 shrink-0 items-center justify-center rounded-[5px] text-text-tertiary transition-colors hover:bg-surface-panel hover:text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
      onClick={() => void handleCopy()}
      title={copied ? '已复制' : `复制${label}`}
      type="button"
    >
      {copied ? (
        <CheckIcon aria-hidden="true" className="size-3 text-success" />
      ) : (
        <CopyIcon aria-hidden="true" className="size-3" />
      )}
    </button>
  );
}

function MetadataList({
  className,
  items,
}: {
  className?: string;
  items: readonly MetadataEntry[];
}) {
  return (
    <dl className={cn('grid min-w-0 gap-x-4 gap-y-2 sm:grid-cols-2', className)}>
      {items.map((item) => {
        const rawText =
          item.copyText ?? (typeof item.value === 'string' || typeof item.value === 'number'
            ? String(item.value)
            : undefined);

        return (
          <div className="min-w-0" key={item.label}>
            <dt className="text-[11px] font-medium text-text-tertiary">{item.label}</dt>
            <dd className="mt-0.5 flex min-w-0 items-start gap-1.5">
              <span className={cn('min-w-0 break-all text-text-primary', item.mono && 'type-mono text-xs')}>
                {item.value}
              </span>
              {item.copyable && rawText && <CopyMetadataButton label={item.label} text={rawText} />}
            </dd>
          </div>
        );
      })}
    </dl>
  );
}

export { MetadataDisclosure, MetadataList };
export type { MetadataDisclosureProps, MetadataEntry };
