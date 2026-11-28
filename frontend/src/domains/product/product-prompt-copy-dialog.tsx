import { useMutation } from '@tanstack/react-query';
import { CopyIcon } from 'lucide-react';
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
import { Textarea } from '@/design-system/primitives/textarea';
import { buildProductPromptCopyBundle } from './product.api';

type ProductPromptCopyButtonProps = {
  csrfToken: string | null;
  productId: string;
  productLabel: string;
};

export function ProductPromptCopyDialogButton({
  csrfToken,
  productId,
  productLabel,
}: ProductPromptCopyButtonProps) {
  const [open, setOpen] = useState(false);
  const [writingGoal, setWritingGoal] = useState('');
  const [targetAudience, setTargetAudience] = useState('');
  const [targetQuestion, setTargetQuestion] = useState('');
  const [copiedText, setCopiedText] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const bundleMutation = useMutation({
    mutationFn: () => buildProductPromptCopyBundle(
      productId,
      {
        writing_goal: writingGoal.trim(),
        target_audience: targetAudience.trim(),
        target_question: targetQuestion.trim(),
      },
      csrfToken,
    ),
    onSuccess: async (data) => {
      setCopiedText(data.combined_copy_text);
      setErrorMessage(null);
      try {
        await navigator.clipboard.writeText(data.combined_copy_text);
        setStatusMessage('已将脱敏后的 PUBLIC 产品资料与提示词复制到剪贴板。');
      } catch {
        setStatusMessage('已生成组合文本，请手动复制下方只读区域内容。');
      }
    },
    onError: (err) => {
      setCopiedText(null);
      setStatusMessage(null);
      setErrorMessage(err instanceof Error ? err.message : '生成公开资料复制包失败');
    },
  });

  return (
    <>
      <Button
        size="sm"
        type="button"
        variant="outline"
        onClick={() => {
          setErrorMessage(null);
          setStatusMessage(null);
          setOpen(true);
        }}
      >
        <CopyIcon aria-hidden="true" className="size-3.5" />
        复制公开资料与提示词
      </Button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>复制公开产品资料与提示词</DialogTitle>
            <DialogDescription>
              目标产品：{productLabel}。仅导出服务端校验为 PUBLIC 的产品事实 Markdown 并剥离内部溯源字段。
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3.5">
            <InlineBanner tone="info">
              安全底线：若产品当前事实未标记为 <strong>PUBLIC</strong> 或正文为空，服务端会拒绝导出，绝不降级外发内部资料。
            </InlineBanner>

            {errorMessage && <InlineBanner role="alert" tone="danger">{errorMessage}</InlineBanner>}
            {statusMessage && <InlineBanner role="status" tone="success">{statusMessage}</InlineBanner>}

            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block space-y-1.5 text-[13px]">
                <span className="font-medium text-text-primary">写作目的（可选）</span>
                <Input
                  placeholder="例如：知乎选型对比 / 应用方案介绍"
                  value={writingGoal}
                  onChange={(e) => setWritingGoal(e.target.value)}
                />
              </label>
              <label className="block space-y-1.5 text-[13px]">
                <span className="font-medium text-text-primary">目标读者（可选）</span>
                <Input
                  placeholder="例如：硬件研发工程师"
                  value={targetAudience}
                  onChange={(e) => setTargetAudience(e.target.value)}
                />
              </label>
            </div>

            <label className="block space-y-1.5 text-[13px]">
              <span className="font-medium text-text-primary">要回答的核心问题（可选）</span>
              <Input
                placeholder="例如：高噪声工控场景下如何抑制共模干扰？"
                value={targetQuestion}
                onChange={(e) => setTargetQuestion(e.target.value)}
              />
            </label>

            {copiedText && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs text-text-muted">
                  <span>PUBLIC 脱敏组合文本</span>
                  <Button
                    size="xs"
                    type="button"
                    variant="outline"
                    onClick={async () => {
                      try {
                        await navigator.clipboard.writeText(copiedText);
                        setStatusMessage('已再次复制到剪贴板。');
                      } catch {
                        setStatusMessage('剪贴板受限，请全选下方文本手动复制。');
                      }
                    }}
                  >
                    再次复制
                  </Button>
                </div>
                <Textarea
                  readOnly
                  aria-label="PUBLIC 公开资料组合文本"
                  className="min-h-48 font-mono text-xs"
                  value={copiedText}
                />
              </div>
            )}
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>关闭</Button>
            <Button
              disabled={bundleMutation.isPending}
              type="button"
              onClick={() => bundleMutation.mutate()}
            >
              {bundleMutation.isPending ? '生成中…' : '生成并复制'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
