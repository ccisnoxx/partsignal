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
import { ArticleProductSelect } from './article-product-select';
import {
  articleGenerationModelsQueryOptions,
  articleKeys,
  generateArticleDraft,
  platformProfilesSimpleQueryOptions,
  type ArticleDetail,
} from './articles.api';
import { createArticleIdempotencyKey, splitKeywords } from './articles.model';

type ArticleGenerateDialogProps = {
  csrfToken: string | null;
  onCreated: (article: ArticleDetail) => void;
  onOpenChange: (open: boolean) => void;
  open: boolean;
};

export function ArticleGenerateDialog({
  csrfToken,
  onCreated,
  onOpenChange,
  open,
}: ArticleGenerateDialogProps) {
  const queryClient = useQueryClient();
  const [productId, setProductId] = useState('');
  const [aiModelId, setAiModelId] = useState('');
  const [platformProfileId, setPlatformProfileId] = useState('');
  const [writingGoal, setWritingGoal] = useState('');
  const [targetAudience, setTargetAudience] = useState('');
  const [targetQuestion, setTargetQuestion] = useState('');
  const [keywordsText, setKeywordsText] = useState('');
  const [idempotencyKey, setIdempotencyKey] = useState(() => createArticleIdempotencyKey());
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const modelsQuery = useQuery({
    ...articleGenerationModelsQueryOptions(),
    enabled: open,
  });

  const platformsQuery = useQuery({
    ...platformProfilesSimpleQueryOptions(),
    enabled: open,
  });

  const readyModels = modelsQuery.data ?? [];
  const platforms = platformsQuery.data ?? [];
  const effectiveAiModelId = readyModels.some((model) => model.id === aiModelId) ? aiModelId : '';

  function resetIdempotency() {
    setIdempotencyKey(createArticleIdempotencyKey());
  }

  function resetFormState() {
    setProductId('');
    setAiModelId('');
    setPlatformProfileId('');
    setWritingGoal('');
    setTargetAudience('');
    setTargetQuestion('');
    setKeywordsText('');
    setErrorMessage(null);
    resetIdempotency();
  }

  function handleDialogOpenChange(nextOpen: boolean) {
    if (!nextOpen && generateMutation.isPending) {
      return;
    }
    if (!nextOpen) {
      resetFormState();
    }
    onOpenChange(nextOpen);
  }

  const generateMutation = useMutation({
    mutationFn: async () => {
      if (!csrfToken) throw new Error('缺少会话 CSRF 令牌，无法发起生成请求');
      if (!productId) throw new Error('请选择关联产品');
      const trimmedModelId = effectiveAiModelId.trim();
      if (!trimmedModelId) {
        throw new Error('请选择已启用且通过测试的 AI 模型');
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
      resetFormState();
      await queryClient.invalidateQueries({ queryKey: articleKeys.lists() });
      onOpenChange(false);
      onCreated(article);
    },
    onError: (err) => {
      setErrorMessage(err instanceof Error ? err.message : '系统 AI 生成草稿失败');
    },
  });

  return (
    <Dialog onOpenChange={handleDialogOpenChange} open={open}>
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

          {errorMessage && (
            <InlineBanner role="alert" tone="danger">
              {errorMessage}
            </InlineBanner>
          )}

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5 text-[13px]">
              <span className="block font-medium text-text-primary">关联产品 *</span>
              <ArticleProductSelect
                ariaLabel="生成草稿关联产品"
                emptyOptionLabel="请选择产品"
                enabled={open}
                searchAriaLabel="搜索生成草稿关联产品"
                value={productId}
                onChange={(nextId) => {
                  setProductId(nextId);
                  resetIdempotency();
                }}
              />
            </div>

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

          <label className="block space-y-1.5 text-[13px]">
            <span className="font-medium text-text-primary">已启用且测试通过的 AI 模型 *</span>
            <select
              aria-label="选择 AI 模型"
              className="h-9 w-full rounded-[var(--radius-control)] border border-border-default bg-surface-panel px-3 text-[13px] text-text-primary"
              disabled={modelsQuery.isLoading || modelsQuery.isError}
              value={effectiveAiModelId}
              onChange={(e) => {
                setAiModelId(e.target.value);
                resetIdempotency();
              }}
            >
              <option value="">
                {modelsQuery.isLoading
                  ? '正在加载可用 AI 模型…'
                  : modelsQuery.isError
                    ? '加载可用 AI 模型失败，请重试'
                    : readyModels.length === 0
                      ? '暂无已启用且通过测试的模型，请联系管理员配置'
                      : '请选择 AI 模型'}
              </option>
              {readyModels.map((model) => (
                <option key={model.id} value={model.id}>
                  {model.channel_name} · {model.display_name}（{model.model_id}）
                </option>
              ))}
            </select>
            {modelsQuery.isError && (
              <div className="flex flex-wrap items-center gap-2 text-xs text-danger">
                <span>
                  {modelsQuery.error instanceof Error ? modelsQuery.error.message : '读取可用 AI 模型失败'}
                </span>
                <Button
                  disabled={modelsQuery.isFetching}
                  size="xs"
                  type="button"
                  variant="outline"
                  onClick={() => void modelsQuery.refetch()}
                >
                  重试加载模型
                </Button>
              </div>
            )}
          </label>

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
            onClick={() => handleDialogOpenChange(false)}
          >
            取消
          </Button>
          <Button
            disabled={generateMutation.isPending || modelsQuery.isLoading || readyModels.length === 0}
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
