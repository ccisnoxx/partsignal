import type { ComponentProps } from 'react';

import { cn } from '@/shared/lib/utils';

type TableDensity = 'comfortable' | 'compact';

type TableShellProps = ComponentProps<'table'> & {
  density?: TableDensity;
  regionLabel: string;
};

function TableShell({
  density = 'comfortable',
  regionLabel,
  className,
  ...props
}: TableShellProps) {
  return (
    <div
      aria-label={regionLabel}
      className="ps-table-region"
      data-slot="table-region"
      role="region"
      tabIndex={0}
    >
      <table
        className={cn('ps-table', className)}
        data-density={density}
        {...props}
      />
    </div>
  );
}

export { TableShell };
export type { TableDensity, TableShellProps };
