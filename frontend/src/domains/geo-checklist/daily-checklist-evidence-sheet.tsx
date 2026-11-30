import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { ExternalLinkIcon } from 'lucide-react';
import { useState } from 'react';

import { InlineBanner } from '@/design-system/feedback/inline-banner';
import { Badge } from '@/design-system/primitives/badge';
import { Button, buttonVariants } from '@/design-system/primitives/button';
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
import { formatBusinessDateTime } from '@/shared/lib/business-time';
import {
  checklistKeys,
  dailyChecklistEvidenceQueryOptions,
  decideCitationLink,
  getChecklistFileDownloadUrl,
  type DailyChecklistItem,
} from './daily-checklist.api';
import { linkStatusLabels, promptCategoryLabels, runStatusLabels } from './daily-checklist.model';

type Props = {
  item: DailyChecklistItem | null;
  csrfToken: string | null;
  onClose: () => void;
};

export function DailyChecklistEvidenceSheet({ item, csrfToken, onClose }: Props) {
  const queryClient = useQueryClient();
  const [actionError, setActionError] = useState<string | null>(null);
  const query = useQuery(dailyChecklistEvidenceQueryOptions(item?.run_id ?? '', Boolean(item)));
  const record = query.data?.items[0];
  const screenshotId = record?.screenshot_file_id ?? null;

  const screenshotQuery = useQuery({
    queryKey: ['geo-checklist-screenshot-url', screenshotId],
    queryFn: () => getChecklistFileDownloadUrl(screenshotId!),
    enabled: Boolean(screenshotId),
    staleTime: 60_000,
    retry: false,
  });

  const decideLinkMutation = useMutation({
    mutationFn: async (input: {
      linkId: string;
      revision: number;
      status: 'CONFIRMED' | 'REJECTED';
    }) => {
      if (!csrfToken) throw new Error('缺少 CSRF 令牌');
      return decideCitationLink(input.linkId, input.revision, input.status, csrfToken);
    },
    onSuccess: async () => {
      setActionError(null);
      await queryClient.invalidateQueries({ queryKey: checklistKeys.all });
      if (item) {
        await queryClient.invalidateQueries({ queryKey: checklistKeys.evidence(item.run_id) });
      }
    },
    onError: (err) => setActionError(err instanceof Error ? err.message : '更新引用归因失败'),
  });

  return (
    <Sheet
      onOpenChange={(open) => {
        if (!open) {
          setActionError(null);
          onClose();
        }
      }}
      open={Boolean(item)}
    >
      <SheetContent size="xl">
        <SheetHeader>
          <SheetTitle>原始回答与引用证据</SheetTitle>
          <SheetDescription>
            {item
              ? `${item.platform_name} · ${item.profile_name} · ${promptCategoryLabels[item.prompt_category]}`
              : '只读观测证据详情'}
          </SheetDescription>
        </SheetHeader>

        <SheetBody className="space-y-4">
          {actionError && <InlineBanner role="alert" tone="danger">{actionError}</InlineBanner>}

          {query.isLoading && (
            <div className="space-y-3" aria-busy="true">
              <Skeleton className="h-28" />
              <Skeleton className="h-44" />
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
              {query.error instanceof Error ? query.error.message : '读取观测证据失败'}
            </InlineBanner>
          )}

          {!query.isLoading && !query.error && !record && item && (
            <div className="space-y-3">
              <InlineBanner tone="neutral">
                当前条目尚无详细文本回答快照（状态：{runStatusLabels[item.status]}）。
              </InlineBanner>
              {item.error_summary && (
                <InlineBanner tone="danger">
                  采集异常（{item.error_code ?? 'FAILED'}）：{item.error_summary}
                </InlineBanner>
              )}
            </div>
          )}

          {record && (
            <div className="space-y-5">
              <div className="flex flex-wrap items-center gap-1.5">
                <Badge variant="info">{record.platform_name}</Badge>
                <Badge
                  variant={
                    record.status === 'COMPLETED'
                      ? 'success'
                      : record.status === 'NEEDS_REVIEW'
                        ? 'warning'
                        : record.status === 'FAILED'
                          ? 'destructive'
                          : 'secondary'
                  }
                >
                  {runStatusLabels[record.status] ?? record.status}
                </Badge>
                {record.is_backfill && (
                  <Badge variant="info">
                    历史补录{record.backfill_source ? ` · ${record.backfill_source}` : ''}
                  </Badge>
                )}
                {record.query_modified && <Badge variant="warning">实际已改问</Badge>}
              </div>

              {record.status === 'NEEDS_REVIEW' && (
                <InlineBanner
                  actions={
                    <Link
                      className={buttonVariants({ size: 'xs', variant: 'default' })}
                      search={{ view: 'runs', run_id: record.run_id }}
                      to="/geo/runs"
                    >
                      前往完整人工复核
                    </Link>
                  }
                  tone="warning"
                >
                  该记录尚未完成人工确认，当前不计入领导效果看板。可先在下方确认候选引用，或前往运行中心完成最终人工复核。
                </InlineBanner>
              )}

              <div className="space-y-2">
                <p className="text-base font-semibold leading-snug text-text-primary">
                  {record.prompt_text}
                </p>
                {record.query_modified && record.actual_prompt_text && (
                  <p className="text-xs text-warning">实际改问：{record.actual_prompt_text}</p>
                )}
              </div>

              {record.error_code && (
                <InlineBanner tone="danger">
                  采集异常（{record.error_code}）：{record.error_summary ?? '未提供详情'}
                </InlineBanner>
              )}

              {record.answer_text ? (
                <blockquote className="max-h-72 overflow-y-auto border-l-2 border-info-border bg-surface-raised/60 py-3 pr-3 pl-4 text-[13px] leading-7 whitespace-pre-wrap text-text-secondary">
                  {record.answer_text}
                </blockquote>
              ) : (
                <p className="text-xs text-text-muted">暂无文本回答快照。</p>
              )}

              {screenshotId && (
                <div className="space-y-2 rounded-[var(--radius-panel)] border border-border-subtle bg-surface-raised/40 p-3.5">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-medium text-text-secondary">回答现场截图证据</span>
                    {screenshotQuery.data?.url && (
                      <a
                        className="inline-flex items-center gap-1 font-medium text-primary hover:underline"
                        href={screenshotQuery.data.url}
                        rel="noreferrer"
                        target="_blank"
                      >
                        新窗口查看原图
                        <ExternalLinkIcon aria-hidden="true" className="size-3" />
                      </a>
                    )}
                  </div>
                  {screenshotQuery.isLoading ? (
                    <Skeleton className="h-36 w-full" />
                  ) : screenshotQuery.data?.url ? (
                    <img
                      alt="人工观测现场截图"
                      className="max-h-64 rounded border border-border-subtle object-contain"
                      src={screenshotQuery.data.url}
                    />
                  ) : (
                    <p className="text-xs text-text-muted">已留存截图证据，暂无法加载预览。</p>
                  )}
                </div>
              )}

              <div className="grid gap-4 rounded-[var(--radius-panel)] border border-border-subtle bg-surface-raised/40 p-4 sm:grid-cols-2">
                <KeyValueList
                  items={[
                    {
                      label: '品牌 / 产品',
                      value: `${record.mentioned_brand ? '是' : '否'} / ${record.mentioned_product ? '是' : '否'}`,
                    },
                    {
                      label: '明确推荐',
                      value:
                        record.recommended === true
                          ? '是'
                          : record.recommended === false
                            ? '否'
                            : '无法判断',
                    },
                    {
                      label: '联网状态',
                      value:
                        record.web_search_observed === true
                          ? '已观察到联网'
                          : record.web_search_observed === false
                            ? '未观察到联网'
                            : '未知',
                    },
                  ]}
                />
                <KeyValueList
                  items={[
                    {
                      label: '实际采集（北京时间）',
                      value: formatBusinessDateTime(record.collected_at ?? record.effective_at),
                    },
                    { label: '系统登记（北京时间）', value: formatBusinessDateTime(record.registered_at) },
                    { label: '记录人', value: record.recorder_name ?? '未指定' },
                  ]}
                />
              </div>

              {record.citation_links.length > 0 && (
                <div className="space-y-2">
                  <h3 className="text-xs font-semibold text-text-primary">引用与文章归因</h3>
                  <ul className="space-y-2 text-xs">
                    {record.citation_links.map((link) => (
                      <li
                        className="space-y-2 rounded-[var(--radius-control)] border border-border-subtle bg-surface-panel p-3"
                        key={link.id}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-medium text-text-primary">
                            {link.article_title ?? '外部引用链接'}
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
                        {link.link_status === 'CANDIDATE' && csrfToken && (
                          <div className="flex flex-wrap gap-2 pt-1">
                            <Button
                              disabled={decideLinkMutation.isPending}
                              onClick={() =>
                                decideLinkMutation.mutate({
                                  linkId: link.id,
                                  revision: link.revision,
                                  status: 'CONFIRMED',
                                })
                              }
                              size="xs"
                              type="button"
                              variant="outline"
                            >
                              确认为我方文章
                            </Button>
                            <Button
                              disabled={decideLinkMutation.isPending}
                              onClick={() =>
                                decideLinkMutation.mutate({
                                  linkId: link.id,
                                  revision: link.revision,
                                  status: 'REJECTED',
                                })
                              }
                              size="xs"
                              type="button"
                              variant="ghost"
                            >
                              排除此匹配
                            </Button>
                          </div>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </SheetBody>

        <SheetFooter>
          {record?.status === 'NEEDS_REVIEW' && (
            <Link
              className={buttonVariants({ variant: 'default' })}
              search={{ view: 'runs', run_id: record.run_id }}
              to="/geo/runs"
            >
              前往完整人工复核
            </Link>
          )}
          <Button onClick={onClose} type="button" variant="outline">
            关闭
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
