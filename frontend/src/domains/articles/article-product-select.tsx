import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';

import { Button } from '@/design-system/primitives/button';
import { Input } from '@/design-system/primitives/input';
import { cn } from '@/shared/lib/utils';
import {
  PRODUCT_OPTIONS_PAGE_SIZE,
  articleProductByIdQueryOptions,
  articleProductOptionsInfiniteQueryOptions,
  type ArticleProductOption,
} from './articles.api';

type ArticleProductSelectProps = {
  ariaLabel: string;
  emptyOptionLabel: string;
  value: string;
  onChange: (productId: string) => void;
  searchAriaLabel?: string;
  enabled?: boolean;
  compact?: boolean;
  className?: string;
};

const selectClass =
  'h-9 rounded-[var(--radius-control)] border border-border-default bg-surface-panel px-3 text-[13px] text-text-primary outline-none transition-[color,border-color,box-shadow] duration-150 hover:border-border-strong focus-visible:border-ring focus-visible:ring-[length:var(--focus-ring-width)] focus-visible:ring-ring/50';

export function ArticleProductSelect({
  ariaLabel,
  emptyOptionLabel,
  value,
  onChange,
  searchAriaLabel,
  enabled = true,
  compact = false,
  className,
}: ArticleProductSelectProps) {
  const [searchText, setSearchText] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [selectedCache, setSelectedCache] = useState<ArticleProductOption | null>(null);

  useEffect(() => {
    const trimmed = searchText.trim();
    const timer = window.setTimeout(() => {
      setDebouncedSearch(trimmed);
    }, trimmed ? 150 : 0);
    return () => window.clearTimeout(timer);
  }, [searchText]);

  const productsQuery = useInfiniteQuery({
    ...articleProductOptionsInfiniteQueryOptions(debouncedSearch),
    enabled,
    placeholderData: (prev) => prev,
  });

  const { loadedItems, loadedIds, total } = useMemo(() => {
    const pages = productsQuery.data?.pages ?? [];
    const seen = new Set<string>();
    const merged: ArticleProductOption[] = [];
    for (const page of pages) {
      for (const item of page.items) {
        if (!seen.has(item.id)) {
          seen.add(item.id);
          merged.push(item);
        }
      }
    }
    const latestTotal = pages.at(-1)?.total ?? merged.length;
    return { loadedItems: merged, loadedIds: seen, total: latestTotal };
  }, [productsQuery.data]);

  const needsSelectedLookup = Boolean(
    enabled
    && value
    && !loadedIds.has(value)
    && selectedCache?.id !== value,
  );

  const selectedProductQuery = useQuery({
    ...articleProductByIdQueryOptions(value),
    enabled: needsSelectedLookup,
  });

  const items = useMemo(() => {
    if (!value || loadedIds.has(value)) return loadedItems;
    if (selectedCache && selectedCache.id === value) {
      return [selectedCache, ...loadedItems];
    }
    if (selectedProductQuery.data && selectedProductQuery.data.id === value) {
      return [selectedProductQuery.data, ...loadedItems];
    }
    return loadedItems;
  }, [loadedItems, loadedIds, value, selectedCache, selectedProductQuery.data]);

  const hasMissingValueFallback = Boolean(value && !items.some((item) => item.id === value));
  // compact 模式只要总产品数超过单页上限或存在检索词就保持搜索框稳定，避免加载第 2 页后突然消失。
  const showSearch =
    !compact
    || total > PRODUCT_OPTIONS_PAGE_SIZE
    || Boolean(productsQuery.hasNextPage)
    || searchText.length > 0;

  function handleSelectChange(nextId: string) {
    const match = items.find((item) => item.id === nextId) ?? null;
    if (match) {
      setSelectedCache(match);
    } else if (!nextId) {
      setSelectedCache(null);
    }
    onChange(nextId);
  }

  return (
    <div className={cn(compact ? 'flex flex-wrap items-center gap-2' : 'space-y-1.5', className)}>
      {showSearch && (
        <Input
          aria-label={searchAriaLabel ?? `搜索${ariaLabel}`}
          className={compact ? 'h-9 w-36 text-[13px]' : 'h-8 text-xs'}
          placeholder="按品牌/型号检索产品…"
          type="search"
          value={searchText}
          onChange={(e) => setSearchText(e.target.value)}
        />
      )}
      <select
        aria-label={ariaLabel}
        className={cn(selectClass, compact ? 'min-w-[10rem]' : 'w-full')}
        disabled={productsQuery.isLoading && items.length === 0}
        value={value}
        onChange={(e) => handleSelectChange(e.target.value)}
      >
        <option value="">
          {productsQuery.isLoading && items.length === 0 ? '正在加载产品…' : emptyOptionLabel}
        </option>
        {hasMissingValueFallback && (
          <option value={value}>
            {selectedProductQuery.isLoading ? '正在加载已选产品…' : `已选产品（${value.slice(0, 8)}…）`}
          </option>
        )}
        {items.map((product) => (
          <option key={product.id} value={product.id}>
            {product.brand} {product.part_number}
          </option>
        ))}
      </select>
      {productsQuery.hasNextPage && (
        <div className={cn('flex items-center gap-2 text-[11px] text-text-muted', compact && 'shrink-0')}>
          <Button
            disabled={productsQuery.isFetchingNextPage}
            size="xs"
            type="button"
            variant="outline"
            onClick={() => void productsQuery.fetchNextPage()}
          >
            {productsQuery.isFetchingNextPage
              ? '加载中…'
              : `加载更多产品（${loadedItems.length}/${total}）`}
          </Button>
        </div>
      )}
      {productsQuery.isError && (
        <p className="text-xs text-danger">
          {productsQuery.error instanceof Error ? productsQuery.error.message : '读取产品列表失败'}
        </p>
      )}
    </div>
  );
}
