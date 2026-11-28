import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { SparklesIcon } from 'lucide-react';
import { useState } from 'react';

import { InlineBanner } from '@/design-system/feedback/inline-banner';
import { Button } from '@/design-system/primitives/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/design-system/primitives/dialog';
import { Input } from '@/design-system/primitives/input';
import {
  aiChannelModelsQueryOptions,
  articleKeys,
  enabledAiChannelsQueryOptions,
  generateArticleDraft,
  platformProfilesSimpleQueryOptions,
  type ArticleDetail,
} from './articles.api';
import { createArticleIdempotencyKey, splitKeywords } from './articles.model';

type ProductOption = {
  id: string;
  brand: string;
  part_number: string;
};

type ArticleGenerateDialogProps = {
  csrfToken: string | null;
  isAdmin: boolean;
  onCreated: (article: ArticleDetail) => void;
  onOpenChange: (open: boolean) => void;
  open: boolean;
  products: readonly ProductOption[];
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function ArticleGenerateDialog({
  csrfToken,
  isAdmin,
  onCreated,
  onOpenChange,
  open,
  products,
}: ArticleGenerateDialogProps) {
  const queryClient = useQueryClient();
  const [productId, setProductId] = useState('');
  const [channelId, setChannelId] = useState('');
  const [aiModelId, setAiModelId] = useState('');
  const [platformProfileId, setPlatformProfileId] = useState('');
  const [writingGoal, setWritingGoal] = useState('');
  const [targetAudience, setTargetAudience] = useState('');
  const [targetQuestion, setTargetQuestion] = useState('');
  const [keywordsText, setKeywordsText] = useState('');
  const [idempotencyKey, setIdempotencyKey] = useState(() => createArticleIdempotencyKey());
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const channelsQuery = useQuery({
    ...enabledAiChannelsQueryOptions(),
    enabled: open && isAdmin,
  });

  const modelsQuery = useQuery({
    ...aiChannelModelsQueryOptions(channelId),
    enabled: open && isAdmin && Boolean(channelId),
  });

  const platformsQuery = useQuery({
    ...platformProfilesSimpleQueryOptions(),
    enabled: open,
  });

  const channels = channelsQuery.data ?? [];
  const models = modelsQuery.data ?? [];
  const readyModels = models.filter((model) => model.is_enabled && model.test_status === 'PASSED');
  const platforms = platformsQuery.data ?? [];

  function resetIdempotency() {
    setIdempotencyKey(createArticleIdempotencyKey());
  }

  const generateMutation = useMutation({
    mutationFn: async () => {
      if (!csrfToken) throw new Error('缺少会话 CSRF 令牌，无法发起生成请求');
      if (!productId) throw new Error('请选择关联产品');
      const trimmedModelId = aiModelId.trim();
      if (!trimmedModelId || !UUID_RE.test(trimmedModelId)) {
        throw new Error('请选择有效的已通过测试模型（或输入合法的模型 UUID）');
      }
      return generateArticleDraft(
        {
          product_id: productId,
          ai_model_id: trimmedModelId,
          platform_profile_id: platformProfileId || null,
          writing_goal: writingGoal.trim(),
          target_audience: targetAudience.trim(),
          target_question: targetQuestion.trim(),
          target_keywords: splitKeywords(keywordsText),
        },
        idempotencyKey,
        csrfToken,
      );
    },
    onSuccess: async (article) => {
      setErrorMessage(null);
      resetIdempotency();
      setWritingGoal('');
      setTargetAudience('');
      setTargetQuestion('');
      setKeywordsText('');
      await queryClient.invalidateQueries({ queryKey: articleKeys.lists() });
      onOpenChange(false);
      onCreated(article);
    },
    onError: (err) => {
      setErrorMessage(err instanceof Error ? err.message : '系统 AI 生成草稿失败');
    },
  });

  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <SparklesIcon aria-hidden="true" className="size-4 text-primary" />
            系统 AI 生成文章草稿
          </DialogTitle>
          <DialogDescription>
            调用后端系统 AI 生成轻量文章草稿；生成结果固定为 DRAFT，并保存不可变 AI 生成快照以供溯源。
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <InlineBanner tone="info">
            外发边界：仅发送已标为 <strong>PUBLIC</strong> 的产品资料并自动剥离内部溯源字段；非 PUBLIC 资料或空白产品资料会被服务端拒绝。
          </InlineBanner>

          {!isAdmin && (
            <InlineBanner tone="warning">
              当前账号为运营/工程角色，后端全局 AI 渠道与模型目录接口（<code>/api/v1/ai-channels</code>）仅限管理员读取。请联系管理员提供已启用且测试通过的模型 UUID 直接发起生成，或使用“一键复制提示词与产品资料”在外部 AI 生成后粘贴录入。
            </InlineBanner>
          )}

          {errorMessage && (
            <InlineBanner role="alert" tone="danger">
              {errorMessage}
            </InlineBanner>
          )}

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block space-y-1.5 text-[13px]">
              <span className="font-medium text-text-primary">关联产品 *</span>
              <select
                aria-label="生成草稿关联产品"
                className="h-9 w-full rounded-[var(--radius-control)] border border-border-default bg-surface-panel px-3 text-[13px] text-text-primary"
                value={productId}
                onChange={(e) => {
                  setProductId(e.target.value);
                  resetIdempotency();
                }}
              >
                <option value="">请选择产品</option>
                {products.map((product) => (
                  <option key={product.id} value={product.id}>
                    {product.brand} {product.part_number}
                  </option>
                ))}
              </select>
            </label>

            <label className="block space-y-1.5 text-[13px]">
              <span className="font-medium text-text-primary">目标平台档案（可选）</span>
              <select
                aria-label="目标平台档案"
                className="h-9 w-full rounded-[var(--radius-control)] border border-border-default bg-surface-panel px-3 text-[13px] text-text-primary"
                value={platformProfileId}
                onChange={(e) => {
                  setPlatformProfileId(e.target.value);
                  resetIdempotency();
                }}
              >
                <option value="">不绑定特定平台 Prompt</option>
                {platforms.map((platform) => (
                  <option key={platform.id} value={platform.id}>
                    {platform.name}
                  </option>
                ))}
              </select>
            </label>
          </div>

          {isAdmin ? (
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block space-y-1.5 text-[13px]">
                <span className="font-medium text-text-primary">已启用 AI 渠道 *</span>
                <select
                  aria-label="选择 AI 渠道"
                  className="h-9 w-full rounded-[var(--radius-control)] border border-border-default bg-surface-panel px-3 text-[13px] text-text-primary"
                  disabled={channelsQuery.isLoading}
                  value={channelId}
                  onChange={(e) => {
                    setChannelId(e.target.value);
                    setAiModelId('');
                    resetIdempotency();
                  }}
                >
                  <option value="">
                    {channelsQuery.isLoading ? '正在加载渠道…' : '请选择已启用渠道'}
                  </option>
                  {channels.map((channel) => (
                    <option key={channel.id} value={channel.id}>
                      {channel.name}（{channel.provider_brand}）
                    </option>
                  ))}
                </select>
                {channelsQuery.isError && (
                  <span className="block text-xs text-danger">
                    {channelsQuery.error instanceof Error ? channelsQuery.error.message : '读取 AI 渠道失败'}
                  </span>
                )}
              </label>

              <label className="block space-y-1.5 text-[13px]">
                <span className="font-medium text-text-primary">已通过测试的模型 *</span>
                <select
                  aria-label="选择 AI 模型"
                  className="h-9 w-full rounded-[var(--radius-control)] border border-border-default bg-surface-panel px-3 text-[13px] text-text-primary"
                  disabled={!channelId || modelsQuery.isLoading}
                  value={aiModelId}
                  onChange={(e) => {
                    setAiModelId(e.target.value);
                    resetIdempotency();
                  }}
                >
                  <option value="">
                    {!channelId
                      ? '请先选择渠道'
                      : modelsQuery.isLoading
                        ? '正在加载模型…'
                        : readyModels.length === 0
                          ? '该渠道暂无已启用且测试通过的模型'
                          : '请选择模型'}
                  </option>
                  {readyModels.map((model) => (
                    <option key={model.id} value={model.id}>
                      {model.display_name}（{model.model_id}）
                    </option>
                  ))}
                </select>
                {modelsQuery.isError && (
                  <span className="block text-xs text-danger">
                    {modelsQuery.error instanceof Error ? modelsQuery.error.message : '读取模型失败'}
                  </span>
                )}
              </label>
            </div>
          ) : (
            <label className="block space-y-1.5 text-[13px]">
              <span className="font-medium text-text-primary">AI 模型 ID（UUID） *</span>
              <Input
                aria-label="AI 模型 ID"
                className="font-mono"
                placeholder="例如 00000000-0000-4000-8000-000000000001"
                value={aiModelId}
                onChange={(e) => {
                  setAiModelId(e.target.value);
                  resetIdempotency();
                }}
              />
            </label>
          )}

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block space-y-1.5 text-[13px]">
              <span className="font-medium text-text-primary">写作目的（可选）</span>
              <Input
                placeholder="例如：工业选型指南 / 常见问题科普"
                value={writingGoal}
                onChange={(e) => {
                  setWritingGoal(e.target.value);
                  resetIdempotency();
                }}
              />
            </label>
            <label className="block space-y-1.5 text-[13px]">
              <span className="font-medium text-text-primary">目标读者（可选）</span>
              <Input
                placeholder="例如：硬件工程师 / 采购选型团队"
                value={targetAudience}
                onChange={(e) => {
                  setTargetAudience(e.target.value);
                  resetIdempotency();
                }}
              />
            </label>
          </div>

          <label className="block space-y-1.5 text-[13px]">
            <span className="font-medium text-text-primary">要回答的核心问题（可选）</span>
            <Input
              placeholder="例如：低功耗运放在 24V 工业传感采样链路中如何控制温漂？"
              value={targetQuestion}
              onChange={(e) => {
                setTargetQuestion(e.target.value);
                resetIdempotency();
              }}
            />
          </label>

          <label className="block space-y-1.5 text-[13px]">
            <span className="font-medium text-text-primary">目标关键词（逗号分隔，可选）</span>
            <Input
              placeholder="例如：低功耗运放, 失调电压, 工业传感"
              value={keywordsText}
              onChange={(e) => {
                setKeywordsText(e.target.value);
                resetIdempotency();
              }}
            />
          </label>

          <p className="font-mono text-[11px] text-text-muted">
            Idempotency-Key: {idempotencyKey}
          </p>
        </div>

        <DialogFooter>
          <Button
            disabled={generateMutation.isPending}
            type="button"
            variant="outline"
            onClick={() => onOpenChange(false)}
          >
            取消
          </Button>
          <Button
            disabled={generateMutation.isPending}
            type="button"
            onClick={() => generateMutation.mutate()}
          >
            {generateMutation.isPending ? '正在生成草稿…' : '生成系统草稿'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
