import { AlertCircleIcon } from 'lucide-react';

import { Button } from '@/design-system/primitives/button';

type RouteErrorProps = {
  error: Error;
  onRetry: () => void;
  title: string;
};

function RouteError({ error, onRetry, title }: RouteErrorProps) {
  return (
    <section
      className="flex flex-col items-center justify-center rounded-[var(--radius-panel)] border border-border-subtle bg-surface-panel px-6 py-14 text-center shadow-[var(--shadow-panel)]"
      role="alert"
    >
      <span
        aria-hidden="true"
        className="mb-4 flex size-14 items-center justify-center rounded-2xl border border-danger-border bg-danger-surface text-danger"
      >
        <AlertCircleIcon className="size-6" />
      </span>
      <h1 className="type-page-title text-text-primary">{title}</h1>
      <p className="mt-2 max-w-lg text-[13px] leading-relaxed text-text-secondary">{error.message}</p>
      <Button className="mt-5" onClick={onRetry} type="button">重试</Button>
    </section>
  );
}

export { RouteError };
