import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { ArrowLeftIcon, ExternalLinkIcon, PencilIcon, PlusIcon } from 'lucide-react';
import { useState } from 'react';

import { RingProgress } from '@/design-system/data-viz/precision-charts';
import { MarkdownPreview } from '@/design-system/editor/markdown-editor';
import { InlineBanner } from '@/design-system/feedback/inline-banner';
import { PageHeader } from '@/design-system/layout/page-header';
import { Badge } from '@/design-system/primitives/badge';
import { Button, buttonVariants } from '@/design-system/primitives/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/design-system/primitives/dialog';
import { Input } from '@/design-system/primitives/input';
import { Skeleton } from '@/design-system/primitives/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/design-system/primitives/tabs';
import { Textarea } from '@/design-system/primitives/textarea';
import { KeyValueList, Panel } from '@/design-system/workspace/panel';
import { Timeline } from '@/design-system/workspace/timeline';
import {
  BUSINESS_TIMEZONE_LABEL,
  formatDateTimeLocalInTimeZone,
  parseBusinessDateTimeLocalToIso,
} from '@/shared/lib/business-time';
import { ArticleEditPanel } from './article-edit-panel';
import {
  articleDetailQueryOptions,
  articleKeys,
  createArticlePublication,
  platformProfilesSimpleQueryOptions,
  updateArticle,
  updateArticlePublication,
  type ArticleRevision,
} from './articles.api';
import {
  articleStatusLabels,
  articleStatusTones,
  originLabels,
  originTones,
  verificationStatusMeta,
  type ArticleStatus,
} from './articles.model';

type Props = {
  articleId: string;
  csrfToken: string | null;
  canOperate: boolean;
};

export function ArticleDetailPage({ articleId, csrfToken, canOperate }: Props) {
  const queryClient = useQueryClient();
  const detailQuery = useQuery(articleDetailQueryOptions(articleId));
  const platformsQuery = useQuery({
    ...platformProfilesSimpleQueryOptions(),
    enabled: canOperate,
  });

  const [activeTab, setActiveTab] = useState<'content' | 'publications' | 'revisions'>('content');
  const [editing, setEditing] = useState(false);
  const [pubDialogOpen, setPubDialogOpen] = useState(false);
  const [selectedRevision, setSelectedRevision] = useState<ArticleRevision | null>(null);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);

  const [platformProfileId, setPlatformProfileId] = useState('');
  const [platformName, setPlatformName] = useState('');
  const [actualTitle, setActualTitle] = useState('');
  const [finalUrl, setFinalUrl] = useState('');
  const [publishedAt, setPublishedAt] = useState(() => formatDateTimeLocalInTimeZone(new Date()));
  const [notes, setNotes] = useState('');
  const [pubError, setPubError] = useState<string | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);

  const registerPub = useMutation({
    mutationFn: async () => {
      if (!csrfToken) throw new Error('缺少 CSRF 令牌');
      if (!platformProfileId && !platformName.trim()) {
        throw new Error('请选择平台档案或填写平台名称');
      }
      if (!finalUrl.trim()) throw new Error('请填写已发布 URL');
      const isoPublished = parseBusinessDateTimeLocalToIso(publishedAt);
      return createArticlePublication(
        articleId,
        {
          platform_profile_id: platformProfileId || null,
          platform_name: platformName.trim() || null,
          actual_title: actualTitle.trim() || detailQuery.data?.title || '',
          final_url: finalUrl.trim(),
          published_at: isoPublished,
          notes: notes.trim(),
        },
        csrfToken,
      );
    },
    onSuccess: async () => {
      setPlatformProfileId('');
      setPlatformName('');
      setActualTitle('');
      setFinalUrl('');
      setNotes('');
      setPubError(null);
      setPubDialogOpen(false);
      setActiveTab('publications');
      await queryClient.invalidateQueries({ queryKey: articleKeys.detail(articleId) });
      await queryClient.invalidateQueries({ queryKey: articleKeys.lists() });
    },
    onError: (err) => setPubError(err instanceof Error ? err.message : '登记发布 URL 失败'),
  });

  const statusMutation = useMutation({
    mutationFn: async (nextStatus: ArticleStatus) => {
      if (!csrfToken || !detailQuery.data) throw new Error('缺少上下文');
      return updateArticle(
        articleId,
        {
          expected_revision: detailQuery.data.revision,
          status: nextStatus,
          change_summary: `状态更新为 ${articleStatusLabels[nextStatus]}`,
        },
        csrfToken,
      );
    },
    onSuccess: async (updated) => {
      setStatusError(null);
      setSavedNotice(`文章状态已更新为「${articleStatusLabels[updated.status]}」。`);
      await queryClient.invalidateQueries({ queryKey: articleKeys.detail(articleId) });
      await queryClient.invalidateQueries({ queryKey: articleKeys.lists() });
    },
    onError: (err) => setStatusError(err instanceof Error ? err.message : '状态更新失败'),
  });

  const togglePubRegistrationMutation = useMutation({
    mutationFn: async (pub: { id: string; revision: number; nextStatus: 'REGISTERED' | 'REMOVED' }) => {
      if (!csrfToken) throw new Error('缺少 CSRF 令牌');
      return updateArticlePublication(
        pub.id,
        {
          expected_revision: pub.revision,
          registration_status: pub.nextStatus,
          comment: pub.nextStatus === 'REMOVED' ? '人工标记下架/移除' : '人工恢复已登记状态',
        },
        csrfToken,
      );
    },
    onSuccess: async (_updated, variables) => {
      setStatusError(null);
      setSavedNotice(
        variables.nextStatus === 'REMOVED'
          ? '已标记发布记录为移除；若文章已无活跃发布位置，状态已同步更新。'
          : '已恢复该发布记录为活跃登记状态。',
      );
      await queryClient.invalidateQueries({ queryKey: articleKeys.detail(articleId) });
      await queryClient.invalidateQueries({ queryKey: articleKeys.lists() });
    },
    onError: (err) => setStatusError(err instanceof Error ? err.message : '更新发布记录失败'),
  });

  if (detailQuery.isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-16 w-full rounded-[var(--radius-panel)]" />
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1.75fr)_minmax(0,1fr)]">
          <Skeleton className="h-96 rounded-[var(--radius-panel)]" />
          <Skeleton className="h-72 rounded-[var(--radius-panel)]" />
        </div>
      </div>
    );
  }
  if (detailQuery.isError || !detailQuery.data) {
    return (
      <InlineBanner role="alert" tone="danger">
        {detailQuery.error instanceof Error ? detailQuery.error.message : '文章不存在或加载失败'}
      </InlineBanner>
    );
  }

  const art = detailQuery.data;
  const platforms = platformsQuery.data ?? [];
  const registeredCount = art.publications.filter((p) => p.registration_status === 'REGISTERED').length;
  const removedCount = art.publications.filter((p) => p.registration_status === 'REMOVED').length;
  const verifiedCount = art.publications.filter((p) => p.verification_status === 'VERIFIED').length;
  const issueCount = art.publications.filter((p) => p.verification_status === 'ISSUE_OPEN').length;

  const hasActivePublication = art.has_active_publication ?? registeredCount > 0;

  return (
    <div className="space-y-6">
      <PageHeader
        badges={(
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge dot variant={articleStatusTones[art.status]}>{articleStatusLabels[art.status]}</Badge>
            <Badge dot={hasActivePublication} variant={hasActivePublication ? 'info' : 'outline'}>
              {hasActivePublication
                ? `在线发布 ${registeredCount} 条`
                : removedCount > 0
                  ? '历史发布均已移除'
                  : '暂无活跃发布'}
            </Badge>
            <Badge className="font-mono" variant="outline">v{art.current_revision}</Badge>
          </div>
        )}
        title={art.title}
        description={`${art.product_label} · ${originLabels[art.origin_type]}${art.external_model_name ? ` (${art.external_model_name})` : ''} · 当前版本 v${art.current_revision}`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {canOperate && !editing && (
              <Button
                size="sm"
                type="button"
                variant="outline"
                onClick={() => {
                  setActiveTab('content');
                  setEditing(true);
                  setSavedNotice(null);
                }}
              >
                <PencilIcon aria-hidden="true" className="size-3.5" />
                编辑正文
              </Button>
            )}
            {canOperate && (
              <Button
                size="sm"
                type="button"
                onClick={() => {
                  setPubError(null);
                  setPublishedAt(formatDateTimeLocalInTimeZone(new Date()));
                  setPubDialogOpen(true);
                }}
              >
                <PlusIcon aria-hidden="true" className="size-3.5" />
                登记发布 URL
              </Button>
            )}
            {canOperate && art.status === 'DRAFT' && (
              <Button
                disabled={statusMutation.isPending || editing}
                size="sm"
                type="button"
                variant="outline"
                onClick={() => statusMutation.mutate('READY')}
              >
                标记为可发布
              </Button>
            )}
            <Link className={buttonVariants({ size: 'sm', variant: 'ghost' })} to="/articles">
              <ArrowLeftIcon aria-hidden="true" className="size-3.5" />
              返回文章列表
            </Link>
          </div>
        }
      />

      {statusError && <InlineBanner role="alert" tone="danger">{statusError}</InlineBanner>}
      {savedNotice && (
        <InlineBanner
          actions={(
            <Button size="xs" type="button" variant="ghost" onClick={() => setSavedNotice(null)}>
              关闭
            </Button>
          )}
          role="status"
          tone="success"
        >
          {savedNotice}
        </InlineBanner>
      )}

      <Tabs
        value={activeTab}
        onValueChange={(value) => {
          if (value === 'content' || value === 'publications' || value === 'revisions') {
            setActiveTab(value);
          }
        }}
      >
        <TabsList variant="line">
          <TabsTrigger value="content">正文与资料</TabsTrigger>
          <TabsTrigger value="publications">发布台账（{art.publications.length}）</TabsTrigger>
          <TabsTrigger value="revisions">修订历史（{art.revisions.length}）</TabsTrigger>
        </TabsList>

        <TabsContent className="mt-5" keepMounted={editing} value="content">
          <div className="grid gap-5 lg:grid-cols-[minmax(0,1.75fr)_minmax(0,1fr)]">
            <div className="min-w-0 space-y-5">
              {editing && canOperate ? (
                <ArticleEditPanel
                  article={art}
                  csrfToken={csrfToken}
                  key={art.id}
                  onCancel={() => setEditing(false)}
                  onReloadCanonical={async () => {
                    const refreshed = await detailQuery.refetch();
                    if (refreshed.isError || !refreshed.data) {
                      throw refreshed.error ?? new Error('重新加载最新版本失败，已保留当前本地草稿');
                    }
                    return refreshed.data;
                  }}
                  onSaved={(updated) => {
                    setEditing(false);
                    setSavedNotice(`已保存新修订 v${updated.current_revision}（Revision ${updated.revision}）。`);
                  }}
                />
              ) : (
                <Panel
                  action={canOperate ? (
                    <Button size="sm" type="button" variant="outline" onClick={() => setEditing(true)}>
                      <PencilIcon aria-hidden="true" className="size-3.5" />
                      修订正文与元数据
                    </Button>
                  ) : undefined}
                  description="Markdown 为文章正文唯一可编辑来源；下方展示经过安全消毒的阅读预览。"
                  flush
                  title="文章正文（Markdown）"
                >
                  {art.summary && (
                    <div className="border-b border-border-subtle bg-surface-raised/60 px-6 py-3.5 text-[13px] text-text-secondary">
                      <span className="font-medium text-text-primary">摘要：</span>
                      {art.summary}
                    </div>
                  )}
                  <MarkdownPreview
                    ariaLabel="文章正文 Markdown 预览"
                    className="max-h-none min-h-64 px-6 py-5"
                    value={art.body_markdown}
                  />
                  {art.target_keywords.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5 border-t border-border-subtle px-6 py-3.5">
                      <span className="mr-1 text-xs text-text-muted">目标关键词：</span>
                      {art.target_keywords.map((kw) => (
                        <Badge key={kw} variant="secondary">{kw}</Badge>
                      ))}
                    </div>
                  )}
                </Panel>
              )}
            </div>

            <div className="min-w-0 space-y-5">
              <Panel title="文章信息">
                <KeyValueList
                  items={[
                    {
                      label: '关联产品',
                      value: (
                        <Link
                          className="font-medium text-primary hover:underline"
                          params={{ productId: art.product_id }}
                          to="/products/$productId"
                        >
                          {art.product_label}
                        </Link>
                      ),
                    },
                    {
                      label: '文章来源',
                      value: (
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Badge variant={originTones[art.origin_type]}>{originLabels[art.origin_type]}</Badge>
                          {art.external_model_name && (
                            <span className="text-xs text-text-muted">{art.external_model_name}</span>
                          )}
                        </div>
                      ),
                    },
                    {
                      label: '当前版本',
                      value: <span className="font-mono">v{art.current_revision}（Revision {art.revision}）</span>,
                    },
                    { label: '维护人', value: art.owner_name || '—' },
                    {
                      label: '最近更新',
                      value: <span className="tabular-nums">{new Date(art.updated_at).toLocaleString('zh-CN', { hour12: false })}</span>,
                    },
                    ...(art.source_content_task_id
                      ? [{
                          label: '高级流程来源',
                          value: (
                            <Link
                              className="text-primary hover:underline"
                              params={{ taskId: art.source_content_task_id }}
                              to="/content/tasks/$taskId"
                            >
                              查看来源内容任务
                            </Link>
                          ),
                        }]
                      : []),
                  ]}
                />
              </Panel>

              <Panel
                action={(
                  <Button
                    size="xs"
                    type="button"
                    variant="ghost"
                    onClick={() => setActiveTab('publications')}
                  >
                    查看全部
                  </Button>
                )}
                title="发布概况"
              >
                <div className="mb-4 flex items-center gap-3.5 rounded-[var(--radius-control)] border border-border-subtle/85 bg-surface-raised/55 p-3">
                  <RingProgress
                    centerLabel={
                      <span className="font-mono text-[10px] font-semibold tabular-nums text-text-primary">
                        {registeredCount > 0 ? `${Math.round((verifiedCount / registeredCount) * 100)}%` : '—'}
                      </span>
                    }
                    size={44}
                    strokeWidth={4}
                    tone="success"
                    value={registeredCount > 0 ? verifiedCount / registeredCount : null}
                  />
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-text-primary">
                      外链核验通过率（登记 ≠ 核验）
                    </div>
                    <div className="mt-0.5 font-mono text-[11px] tabular-nums text-text-muted">
                      已核验 {verifiedCount} / 活跃登记 {registeredCount} 条
                    </div>
                  </div>
                </div>
                <KeyValueList
                  items={[
                    { label: '已登记有效 URL', value: <span className="font-mono font-semibold tabular-nums">{registeredCount} 条</span> },
                    { label: '已核验通过', value: <Badge dot={verifiedCount > 0} variant={verifiedCount > 0 ? 'success' : 'secondary'}>{verifiedCount} 条</Badge> },
                    { label: '待处理问题', value: <Badge dot={issueCount > 0} variant={issueCount > 0 ? 'warning' : 'secondary'}>{issueCount} 条</Badge> },
                    { label: '已标记移除', value: <span className="font-mono tabular-nums text-text-muted">{removedCount} 条</span> },
                  ]}
                />
              </Panel>

              {art.ai_generation_snapshots.length > 0 && (
                <Panel
                  description="系统 AI 生成记录不可变，严格遵循 PUBLIC 外发底线。"
                  title="系统 AI 生成溯源"
                >
                  <div className="space-y-3">
                    {art.ai_generation_snapshots.map((snap) => (
                      <div
                        key={snap.id}
                        className="rounded-[var(--radius-control)] border border-border-subtle bg-surface-raised p-3 text-xs"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-mono font-medium text-text-primary">
                            {snap.provider_model_snapshot}
                          </span>
                          <Badge variant="success">{snap.product_facts_classification}</Badge>
                        </div>
                        <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-text-muted">
                          <span>
                            费用：{snap.cost_amount ? `${snap.cost_amount} ${snap.cost_currency ?? ''}` : '未上报'}
                          </span>
                          <span className="tabular-nums">
                            {new Date(snap.created_at).toLocaleString('zh-CN', { hour12: false })}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                </Panel>
              )}
            </div>
          </div>
        </TabsContent>

        <TabsContent className="mt-5" value="publications">
          <Panel
            action={canOperate ? (
              <Button
                size="sm"
                type="button"
                onClick={() => {
                  setPubError(null);
                  setPublishedAt(formatDateTimeLocalInTimeZone(new Date()));
                  setPubDialogOpen(true);
                }}
              >
                <PlusIcon aria-hidden="true" className="size-3.5" />
                登记发布 URL
              </Button>
            ) : undefined}
            description="同一篇文章可登记多个平台发布 URL；“已人工登记（未核验）”与“已核验通过”明确分离，用于后续引用精确匹配。"
            flush
            title={`多平台发布位置台账（${art.publications.length} 条）`}
          >
            <div className="overflow-x-auto">
              <table className="ps-table w-full text-left">
                <thead>
                  <tr>
                    <th>平台</th>
                    <th>实际标题与发布 URL</th>
                    <th>登记状态</th>
                    <th>核验状态</th>
                    <th>发布时间</th>
                    <th>操作</th>
                  </tr>
                </thead>
                <tbody>
                  {art.publications.length === 0 ? (
                    <tr>
                      <td className="py-8 text-center text-text-muted" colSpan={6}>
                        尚未登记外部发布 URL。{canOperate ? '点击右上角“登记发布 URL”补充平台外链。' : ''}
                      </td>
                    </tr>
                  ) : art.publications.map((pub) => {
                    const verMeta = verificationStatusMeta[pub.verification_status];
                    return (
                      <tr key={pub.id}>
                        <td className="whitespace-nowrap font-medium text-text-primary">
                          {pub.platform_name_snapshot}
                          {pub.platform_account_label_snapshot && (
                            <span className="mt-0.5 block text-xs font-normal text-text-muted">
                              {pub.platform_account_label_snapshot}
                            </span>
                          )}
                        </td>
                        <td className="max-w-md">
                          <p className="font-medium text-text-primary">{pub.actual_title}</p>
                          <a
                            className="mt-0.5 inline-flex items-center gap-1 break-all font-mono text-xs text-primary hover:underline"
                            href={pub.final_url}
                            rel="noreferrer"
                            target="_blank"
                          >
                            {pub.final_url}
                            <ExternalLinkIcon aria-hidden="true" className="size-3 shrink-0" />
                          </a>
                          {pub.notes && <p className="mt-1 text-xs text-text-muted">备注：{pub.notes}</p>}
                        </td>
                        <td className="whitespace-nowrap">
                          <Badge dot variant={pub.registration_status === 'REGISTERED' ? 'info' : 'outline'}>
                            {pub.registration_status === 'REGISTERED' ? '已登记' : '已移除'}
                          </Badge>
                        </td>
                        <td className="whitespace-nowrap">
                          <Badge dot variant={verMeta.tone}>{verMeta.label}</Badge>
                        </td>
                        <td className="whitespace-nowrap font-mono text-xs text-text-secondary tabular-nums">
                          {new Date(pub.published_at).toLocaleString('zh-CN', { hour12: false })}
                        </td>
                        <td className="whitespace-nowrap">
                          {canOperate && (
                            <Button
                              disabled={togglePubRegistrationMutation.isPending}
                              size="xs"
                              type="button"
                              variant="ghost"
                              onClick={() => togglePubRegistrationMutation.mutate({
                                id: pub.id,
                                revision: pub.revision,
                                nextStatus: pub.registration_status === 'REGISTERED' ? 'REMOVED' : 'REGISTERED',
                              })}
                            >
                              {pub.registration_status === 'REGISTERED' ? '标记移除' : '恢复登记'}
                            </Button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Panel>
        </TabsContent>

        <TabsContent className="mt-5" value="revisions">
          <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]">
            <Panel
              description="每次保存均生成不可变修订快照，点击任意版本可只读查看当时正文。"
              title={`修订历史（${art.revisions.length} 版）`}
            >
              <Timeline
                emptyMessage="暂无修订记录"
                items={art.revisions.map((rev) => ({
                  id: rev.id,
                  title: `v${rev.revision_no} · ${rev.change_summary || '正文更新'}`,
                  description: `修订人：${rev.created_by_name || '系统'} · 哈希 ${rev.content_hash.slice(0, 10)}`,
                  meta: (
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-xs tabular-nums">
                        {new Date(rev.created_at).toLocaleString('zh-CN', { hour12: false })}
                      </span>
                      <Button
                        size="xs"
                        type="button"
                        variant={selectedRevision?.id === rev.id ? 'secondary' : 'outline'}
                        onClick={() => setSelectedRevision(rev)}
                      >
                        查看快照
                      </Button>
                    </div>
                  ),
                }))}
              />
            </Panel>

            <Panel
              action={selectedRevision ? <Badge variant="outline">只读快照 · v{selectedRevision.revision_no}</Badge> : undefined}
              description={selectedRevision
                ? `标题：${selectedRevision.title} · 变更说明：${selectedRevision.change_summary || '无'}`
                : '从左侧选择任一修订版本以只读对照其快照正文。'}
              flush={Boolean(selectedRevision)}
              title="历史版本只读快照"
            >
              {selectedRevision ? (
                <MarkdownPreview
                  ariaLabel={`历史修订 v${selectedRevision.revision_no} 只读预览`}
                  className="max-h-[34rem] px-6 py-5"
                  value={selectedRevision.body_markdown}
                />
              ) : (
                <p className="text-[13px] text-text-muted">
                  点击左侧修订时间线中的版本号，即可在此只读查看该版本的冻结正文与哈希指纹。
                </p>
              )}
            </Panel>
          </div>
        </TabsContent>
      </Tabs>

      <Dialog open={pubDialogOpen} onOpenChange={setPubDialogOpen}>
        <DialogContent className="sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>登记发布 URL</DialogTitle>
            <DialogDescription>
              将本文在外部分发平台的真实链接登记入库。登记完成后状态为“已人工登记（未核验）”，不会自动伪造核验结果。
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3.5">
            {pubError && <InlineBanner role="alert" tone="danger">{pubError}</InlineBanner>}
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block space-y-1.5 text-[13px]">
                <span className="font-medium text-text-primary">已配置平台档案（可选）</span>
                <select
                  aria-label="选择已配置平台"
                  className="h-9 w-full rounded-[var(--radius-control)] border border-border-default bg-surface-panel px-3 text-[13px] text-text-primary shadow-[var(--shadow-control)] outline-none transition-[color,border-color,box-shadow] duration-150 hover:border-border-strong focus-visible:border-ring focus-visible:ring-[length:var(--focus-ring-width)] focus-visible:ring-ring/50"
                  value={platformProfileId}
                  onChange={(e) => {
                    const nextId = e.target.value;
                    setPlatformProfileId(nextId);
                    const matched = platforms.find((p) => p.id === nextId);
                    if (matched && !platformName) setPlatformName(matched.name);
                  }}
                >
                  <option value="">自定义输入平台名称</option>
                  {platforms.map((platform) => (
                    <option key={platform.id} value={platform.id}>
                      {platform.name}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block space-y-1.5 text-[13px]">
                <span className="font-medium text-text-primary">发布平台名称 *</span>
                <Input
                  aria-label="发布平台名称"
                  placeholder="如：知乎 / 微信公众号 / CSDN"
                  value={platformName}
                  onChange={(e) => setPlatformName(e.target.value)}
                />
              </label>
            </div>

            <label className="block space-y-1.5 text-[13px]">
              <span className="font-medium text-text-primary">实际发布标题</span>
              <Input
                aria-label="发布实际标题"
                placeholder="留空则默认使用当前文章主标题"
                value={actualTitle}
                onChange={(e) => setActualTitle(e.target.value)}
              />
            </label>

            <label className="block space-y-1.5 text-[13px]">
              <span className="font-medium text-text-primary">发布链接 URL *</span>
              <Input
                aria-label="发布链接 URL"
                className="font-mono"
                placeholder="https://..."
                value={finalUrl}
                onChange={(e) => setFinalUrl(e.target.value)}
              />
            </label>

            <label className="block space-y-1.5 text-[13px]">
              <span className="font-medium text-text-primary">发布时间（{BUSINESS_TIMEZONE_LABEL}） *</span>
              <Input
                aria-label="发布时间"
                type="datetime-local"
                value={publishedAt}
                onChange={(e) => setPublishedAt(e.target.value)}
              />
            </label>

            <label className="block space-y-1.5 text-[13px]">
              <span className="font-medium text-text-primary">备注（可选）</span>
              <Textarea
                aria-label="发布备注"
                className="min-h-20"
                placeholder="可记录栏目、首发/转载说明等"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
              />
            </label>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setPubDialogOpen(false)}>取消</Button>
            <Button disabled={registerPub.isPending} type="button" onClick={() => registerPub.mutate()}>
              {registerPub.isPending ? '登记中…' : '确认登记'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
