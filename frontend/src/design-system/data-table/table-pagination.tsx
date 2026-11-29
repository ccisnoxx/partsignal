import { ChevronLeftIcon, ChevronRightIcon } from 'lucide-react';

import { Button } from '@/design-system/primitives/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/design-system/primitives/select';

import { cn } from '@/shared/lib/utils';

type TablePaginationProps = {
  className?: string;
  flush?: boolean;
  onPageIndexChange: (pageIndex: number) => void;
  onPageSizeChange: (pageSize: number) => void;
  pageCount: number;
  pageIndex: number;
  pageSize: number;
  pageSizeOptions?: readonly number[];
  totalItems: number;
};

function TablePagination({
  className,
  flush = false,
  onPageIndexChange,
  onPageSizeChange,
  pageCount,
  pageIndex,
  pageSize,
  pageSizeOptions = [10, 20, 50],
  totalItems,
}: TablePaginationProps) {
  const sizeItems = pageSizeOptions.map((size) => ({ label: `${size} 条/页`, value: String(size) }));
  const currentPage = pageCount === 0 ? 0 : pageIndex + 1;

  return (
    <nav
      aria-label="表格分页"
      className={cn(
        'flex flex-col gap-2 text-xs text-text-muted sm:flex-row sm:items-center sm:justify-between',
        flush
          ? 'border-t border-border-subtle px-5 py-3 sm:px-6'
          : 'rounded-[var(--radius-panel)] border border-border-subtle bg-surface-panel px-4 py-3 shadow-[var(--shadow-panel)]',
        className,
      )}
    >
      <span className="tabular-nums">共 {totalItems} 条</span>
      <div className="flex flex-wrap items-center gap-2">
        <Select
          items={sizeItems}
          onValueChange={(value) => value && onPageSizeChange(Number(value))}
          value={String(pageSize)}
        >
          <SelectTrigger aria-label="每页条数" size="sm">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {sizeItems.map((item) => (
              <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <span aria-live="polite" className="px-1 tabular-nums text-text-secondary">第 {currentPage} / {pageCount} 页</span>
        <Button
          aria-label="上一页"
          disabled={pageIndex <= 0 || pageCount === 0}
          onClick={() => onPageIndexChange(pageIndex - 1)}
          size="icon-sm"
          type="button"
          variant="outline"
        >
          <ChevronLeftIcon />
        </Button>
        <Button
          aria-label="下一页"
          disabled={pageCount === 0 || pageIndex >= pageCount - 1}
          onClick={() => onPageIndexChange(pageIndex + 1)}
          size="icon-sm"
          type="button"
          variant="outline"
        >
          <ChevronRightIcon />
        </Button>
      </div>
    </nav>
  );
}

export { TablePagination };
export type { TablePaginationProps };
