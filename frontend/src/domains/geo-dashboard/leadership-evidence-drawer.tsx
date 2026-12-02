import { useQuery } from '@tanstack/react-query';
import { CheckIcon, CopyIcon, ExternalLinkIcon, FileTextIcon } from 'lucide-react';
import { useState } from 'react';

import { InlineBanner } from '@/design-system/feedback/inline-banner';
import { Badge } from '@/design-system/primitives/badge';
import { Button } from '@/design-system/primitives/button';
import {
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/design-system/primitives/sheet';
import { Skeleton } from '@/design-system/primitives/skeleton';
import { EmptyState, KeyValueList } from '@/design-system/workspace/panel';
import { cn } from '@/shared/lib/utils';
import {
  leadershipEvidenceQueryOptions,
  type LeadershipEvidenceQueryParams,
} from './leadership-dashboard.api';
import {
  citationObsLabels,
  collectionModeLabels,
  formatShortDateTime,
  linkStatusLabels,
  runStatusLabels,
} from './leadership-dashboard.model';

export type EvidenceSelection = {
  title: string;
  params: LeadershipEvidenceQueryParams;
};

type Props = {
  selection: EvidenceSelection | null;
  onClose: () => void;
};

type EvidenceFilterMode = 'ALL' | 'MENTIONED' | 'CITED' | 'ATTENTION';

export function LeadershipEvidenceDrawer({ selection, onClose }: Props) {
  const query = useQuery(
    leadershipEvidenceQueryOptions(selection?.params ?? {}, Boolean(selection)),
  );
  const [filterState, setFilterState] = useState<{
    selection: EvidenceSelection | null;
    mode: EvidenceFilterMode;
  }>({ selection: null, mode: 'ALL' });
  const [copiedState, setCopiedState] = useState<{
    selection: EvidenceSelection | null;
    runId: string | null;
  }>({ selection: null, runId: null });

  const filterMode: EvidenceFilterMode =
    filterState.selection === selection ? filterState.mode : 'ALL';
  const copiedRunId = copiedState.selection === selection ? copiedState.runId : null;

  function setFilterMode(mode: EvidenceFilterMode) {
    setFilterState({ selection, mode });
  }

  const allItems = query.data?.items ?? [];
  const visibleItems =
    filterMode === 'ALL'
      ? allItems
      : allItems.filter((item) => {
          if (filterMode === 'MENTIONED') return Boolean(item.mentioned_brand || item.mentioned_product);
          if (filterMode === 'CITED') return item.citation_links.length > 0;
          return item.status === 'NEEDS_REVIEW' || item.status === 'FAILED';
        });

  async function handleCopyAnswer(runId: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedState({ selection, runId });
      window.setTimeout(() => {
        setCopiedState((curr) =>
          curr.selection === selection && curr.runId === runId
            ? { selection, runId: null }
            : curr,
        );
      }, 2000);
    } catch {
      // 无剪贴板权限时静默忽略，用户仍可直接选中正文复制。
    }
  }

  return (
    <Sheet
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      open={Boolean(selection)}
    >
      <SheetContent size="xl">
        <SheetHeader className="bg-surface-canvas/70">
          <div className="flex flex-wrap items-center gap-2">
            <SheetTitle>原始回答与引用证据{selection ? `：${selection.title}` : ''}</SheetTitle>
            {query.data && (
              <Badge dot variant="info">
                共 {query.data.items.length} 条只读证据
              </Badge>
            )}
          </div>
          <SheetDescription>
            展示底层观测回答原文、实际采集与登记时间、联网/引用检查状态及文章台账归因关系（只读）。
          </SheetDescription>
        </SheetHeader>

        <SheetBody className="space-y-4 bg-surface-canvas/45">
          {query.isLoading && (
            <div className="space-y-3" aria-busy="true">
              <Skeleton className="h-36 rounded-[var(--radius-panel)]" />
              <Skeleton className="h-36 rounded-[var(--radius-panel)]" />
            </div>
          )}

          {query.error && (
            <InlineBanner
              actions={
                <Button onClick={() => void query.refetch()} size="sm" type="button" variant="outline">
                  重试
                </Button>
              }
              tone="danger"
            >
              {query.error instanceof Error ? query.error.message : '证据加载失败'}
            </InlineBanner>
          )}

          {query.data && allItems.length === 0 && (
            <EmptyState
              className="py-12"
              description="当前筛选与统计条件下尚未找到对应的观测回答记录。"
              title="暂无可展示的观测证据"
            />
          )}

          {query.data && allItems.length > 1 && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-control)] border border-border-subtle bg-surface-panel px-3 py-2 text-xs">
              <div
                aria-label="按证据状态筛选"
                className="inline-flex flex-wrap items-center gap-1"
                role="group"
              >
                {(
                  [
                    { key: 'ALL', label: `全部 (${allItems.length})` },
                    {
                      key: 'MENTIONED',
                      label: `已提及 (${allItems.filter((i) => i.mentioned_brand || i.mentioned_product).length})`,
                    },
                    {
                      key: 'CITED',
                      label: `含引用 (${allItems.filter((i) => i.citation_links.length > 0).length})`,
                    },
                    {
                      key: 'ATTENTION',
                      label: `待判/异常 (${allItems.filter((i) => i.status === 'NEEDS_REVIEW' || i.status === 'FAILED').length})`,
                    },
                  ] as const
                ).map((opt) => (
                  <button
                    aria-pressed={filterMode === opt.key}
                    className={cn(
                      'rounded-[5px] px-2 py-1 text-[11.5px] font-medium tabular-nums transition-colors',
                      filterMode === opt.key
                        ? 'bg-surface-selected text-info'
                        : 'text-text-muted hover:bg-surface-raised hover:text-text-primary',
                    )}
                    key={opt.key}
                    onClick={() => setFilterMode(opt.key)}
                    type="button"
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
              {filterMode !== 'ALL' && (
                <button
                  className="text-[11px] font-medium text-primary hover:underline"
                  onClick={() => setFilterMode('ALL')}
                  type="button"
                >
                  显示全部
                </button>
              )}
            </div>
          )}

          {query.data && allItems.length > 0 && visibleItems.length === 0 && (
            <EmptyState
              action={
                <Button onClick={() => setFilterMode('ALL')} size="sm" type="button" variant="outline">
                  查看全部证据
                </Button>
              }
              className="py-10"
              description="当前子筛选条件下无匹配记录。"
              title="无匹配证据"
            />
          )}

          {visibleItems.map((item) => (
            <article
              className="space-y-4 rounded-[var(--radius-panel)] border border-border-subtle/95 bg-surface-panel p-5 shadow-[var(--shadow-panel)]"
              key={item.run_id}
            >
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-subtle/75 pb-3">
                <div className="flex flex-wrap items-center gap-1.5">
                  <Badge variant="info">{item.platform_name}</Badge>
                  <Badge variant="outline">
                    {collectionModeLabels[item.collection_mode] ?? item.collection_mode}
                  </Badge>
                  <Badge
                    dot
                    variant={
                      item.status === 'COMPLETED'
                        ? 'success'
                        : item.status === 'NEEDS_REVIEW'
                          ? 'warning'
                          : item.status === 'FAILED'
                            ? 'destructive'
                            : 'secondary'
                    }
                  >
                    {runStatusLabels[item.status] ?? item.status}
                  </Badge>
                  {item.is_backfill && (
                    <Badge dot variant="info">
                      历史补录{item.backfill_source ? ` · ${item.backfill_source}` : ''}
                    </Badge>
                  )}
                  {item.query_modified && (
                    <Badge dot variant="warning">
                      实际已改问（不计入固定基线）
                    </Badge>
                  )}
                </div>
                <span className="font-mono text-[11px] tabular-nums text-text-muted">
                  采集 {formatShortDateTime(item.collected_at ?? item.effective_at)} · 登记{' '}
                  {formatShortDateTime(item.registered_at)}
                </span>
              </div>

              <div className="space-y-1.5">
                <p className="text-[15px] leading-snug font-semibold text-text-primary">
                  {item.prompt_text}
                </p>
                {item.query_modified && item.actual_prompt_text && (
                  <p className="text-xs text-warning">实际改问原文：{item.actual_prompt_text}</p>
                )}
              </div>

              {item.error_code && (
                <InlineBanner tone="danger">
                  采集异常（{item.error_code}）：{item.error_summary ?? '未提供详情'}
                </InlineBanner>
              )}

              {item.answer_text ? (
                <div className="overflow-hidden rounded-[var(--radius-control)] border border-border-subtle/90 bg-surface-raised/55">
                  <div className="flex items-center justify-between gap-2 border-b border-border-subtle/70 bg-surface-raised/85 px-3.5 py-2 text-[11px] font-medium text-text-tertiary">
                    <span className="inline-flex items-center gap-1.5">
                      <FileTextIcon aria-hidden="true" className="size-3.5" />
                      <span>AI 回答原文快照（只读）</span>
                    </span>
                    <button
                      aria-label="复制回答原文"
                      className="inline-flex items-center gap-1 rounded-[5px] px-1.5 py-0.5 text-[11px] font-medium text-text-secondary transition-colors hover:bg-surface-panel hover:text-text-primary focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                      onClick={() => void handleCopyAnswer(item.run_id, item.answer_text ?? '')}
                      type="button"
                    >
                      {copiedRunId === item.run_id ? (
                        <>
                          <CheckIcon aria-hidden="true" className="size-3 text-success" />
                          <span className="text-success">已复制</span>
                        </>
                      ) : (
                        <>
                          <CopyIcon aria-hidden="true" className="size-3" />
                          <span>复制原文</span>
                        </>
                      )}
                    </button>
                  </div>
                  <blockquote className="max-h-72 overflow-y-auto px-4 py-3 text-[13px] leading-[1.75] whitespace-pre-wrap text-text-secondary">
                    {item.answer_text}
                  </blockquote>
                </div>
              ) : (
                <p className="text-xs text-text-tertiary">暂无文本回答快照。</p>
              )}

              <div className="grid gap-4 border-t border-border-subtle pt-4 md:grid-cols-2">
                <KeyValueList
                  items={[
                    {
                      label: '品牌 / 产品',
                      value: (
                        <div className="flex flex-wrap gap-1.5">
                          <Badge dot variant={item.mentioned_brand ? 'success' : 'secondary'}>
                            品牌：{item.mentioned_brand ? '是' : '否'}
                          </Badge>
                          <Badge dot variant={item.mentioned_product ? 'success' : 'secondary'}>
                            产品：{item.mentioned_product ? '是' : '否'}
                          </Badge>
                        </div>
                      ),
                    },
                    {
                      label: '明确推荐',
                      value: (
                        <Badge
                          dot
                          variant={
                            item.recommended === true
                              ? 'success'
                              : item.recommended === false
                                ? 'secondary'
                                : 'warning'
                          }
                        >
                          {item.recommended === true ? '是' : item.recommended === false ? '否' : '无法判断'}
                        </Badge>
                      ),
                    },
                  ]}
                />
                <KeyValueList
                  items={[
                    {
                      label: '联网状态',
                      value:
                        item.web_search_observed === true
                          ? '已观察到联网'
                          : item.web_search_observed === false
                            ? '未观察到联网'
                            : '未知',
                    },
                    {
                      label: '引用检查',
                      value: item.citation_observation_status
                        ? (citationObsLabels[item.citation_observation_status] ??
                          item.citation_observation_status)
                        : '未填写',
                    },
                    { label: '记录人', value: item.recorder_name ?? '系统/未指定' },
                  ]}
                />
              </div>

              {item.citation_links.length > 0 && (
                <div className="space-y-2 border-t border-border-subtle pt-4">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs font-semibold text-text-primary">回答中的引用与文章归因</p>
                    <span className="text-[11px] tabular-nums text-text-tertiary">
                      {item.citation_links.length} 条链接
                    </span>
                  </div>
                  <ul className="space-y-2 text-xs">
                    {item.citation_links.map((link) => (
                      <li
                        className="space-y-1.5 rounded-[var(--radius-control)] border border-border-subtle bg-surface-raised/55 p-3 transition-colors hover:bg-surface-hover/70"
                        key={link.id}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-medium text-text-primary">
                            {link.article_title ?? '外部引用链接'}
                            {link.platform_name && (
                              <span className="ml-1.5 font-normal text-text-muted">
                                · {link.platform_name}
                              </span>
                            )}
                          </span>
                          <Badge
                            dot
                            variant={
                              link.link_status === 'AUTO_EXACT' || link.link_status === 'CONFIRMED'
                                ? 'success'
                                : link.link_status === 'CANDIDATE'
                                  ? 'warning'
                                  : 'secondary'
                            }
                          >
                            {linkStatusLabels[link.link_status] ?? link.link_status}
                          </Badge>
                        </div>
                        <a
                          className="inline-flex max-w-full items-center gap-1 break-all font-mono text-[11px] text-primary hover:underline"
                          href={link.citation_url}
                          rel="noreferrer"
                          target="_blank"
                        >
                          <span>{link.citation_url}</span>
                          <ExternalLinkIcon aria-hidden="true" className="size-3 shrink-0 opacity-70" />
                        </a>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </article>
          ))}
        </SheetBody>

        <SheetFooter>
          <Button onClick={onClose} type="button" variant="outline">
            关闭
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
