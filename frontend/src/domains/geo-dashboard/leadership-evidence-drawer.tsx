import { useQuery } from '@tanstack/react-query';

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
import { KeyValueList } from '@/design-system/workspace/panel';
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

export function LeadershipEvidenceDrawer({ selection, onClose }: Props) {
  const query = useQuery(
    leadershipEvidenceQueryOptions(selection?.params ?? {}, Boolean(selection)),
  );

  return (
    <Sheet
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      open={Boolean(selection)}
    >
      <SheetContent size="xl">
        <SheetHeader>
          <SheetTitle>原始回答与引用证据{selection ? `：${selection.title}` : ''}</SheetTitle>
          <SheetDescription>
            展示底层观测回答原文、实际采集与登记时间、联网/引用检查状态及文章台账归因关系（只读）。
          </SheetDescription>
        </SheetHeader>

        <SheetBody className="space-y-4">
          {query.isLoading && (
            <div className="space-y-3" aria-busy="true">
              <Skeleton className="h-32 rounded-[var(--radius-panel)]" />
              <Skeleton className="h-32 rounded-[var(--radius-panel)]" />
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

          {query.data && query.data.items.length === 0 && (
            <InlineBanner tone="neutral">当前条件下暂无可展示的观测证据。</InlineBanner>
          )}

          {query.data?.items.map((item) => (
            <article
              className="space-y-4 rounded-[var(--radius-panel)] border border-border-subtle bg-surface-panel p-5 shadow-[var(--shadow-panel)]"
              key={item.run_id}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <Badge variant="info">{item.platform_name}</Badge>
                  <Badge variant="outline">
                    {collectionModeLabels[item.collection_mode] ?? item.collection_mode}
                  </Badge>
                  <Badge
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
                    <Badge variant="info">
                      历史补录{item.backfill_source ? ` · ${item.backfill_source}` : ''}
                    </Badge>
                  )}
                  {item.query_modified && <Badge variant="warning">实际已改问（不计入固定基线）</Badge>}
                </div>
                <span className="text-[11px] tabular-nums text-text-muted">
                  采集 {formatShortDateTime(item.collected_at ?? item.effective_at)} · 登记{' '}
                  {formatShortDateTime(item.registered_at)}
                </span>
              </div>

              <div className="space-y-1.5">
                <p className="text-base font-semibold leading-snug text-text-primary">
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
                <blockquote className="max-h-72 overflow-y-auto border-l-2 border-info-border bg-surface-raised/60 py-3 pr-3 pl-4 text-[13px] leading-7 whitespace-pre-wrap text-text-secondary">
                  {item.answer_text}
                </blockquote>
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
                          <Badge variant={item.mentioned_brand ? 'success' : 'secondary'}>
                            品牌：{item.mentioned_brand ? '是' : '否'}
                          </Badge>
                          <Badge variant={item.mentioned_product ? 'success' : 'secondary'}>
                            产品：{item.mentioned_product ? '是' : '否'}
                          </Badge>
                        </div>
                      ),
                    },
                    {
                      label: '明确推荐',
                      value: (
                        <Badge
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
                  <p className="text-xs font-semibold text-text-primary">回答中的引用与文章归因</p>
                  <ul className="space-y-2 text-xs">
                    {item.citation_links.map((link) => (
                      <li
                        className="space-y-1.5 rounded-[var(--radius-control)] border border-border-subtle bg-surface-raised/60 p-3"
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
                        <p className="break-all font-mono text-[11px] text-text-muted">
                          {link.citation_url}
                        </p>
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
