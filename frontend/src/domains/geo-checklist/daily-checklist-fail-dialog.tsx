import { useMutation } from '@tanstack/react-query';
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
import { Panel } from '@/design-system/workspace/panel';
import { Timeline } from '@/design-system/workspace/timeline';
import { failManualObservation, type DailyChecklistItem } from './daily-checklist.api';
import { manualFailLabels, type ManualFailCode } from './daily-checklist.model';

const selectClass =
  'h-9 w-full rounded-[var(--radius-control)] border border-border-default bg-surface-panel px-3 text-[13px] text-text-primary outline-none transition-[color,border-color,box-shadow] duration-150 hover:border-border-strong focus-visible:border-ring focus-visible:ring-[length:var(--focus-ring-width)] focus-visible:ring-ring/50';

type Props = {
  item: DailyChecklistItem;
  csrfToken: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onFailed: () => Promise<void>;
};

export function DailyChecklistFailDialog({
  item,
  csrfToken,
  open,
  onOpenChange,
  onFailed,
}: Props) {
  const [failCode, setFailCode] = useState<ManualFailCode>('MANUAL_TIMEOUT');
  const [failSummary, setFailSummary] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const failMutation = useMutation({
    mutationFn: async () => {
      if (!csrfToken) throw new Error('缺少 CSRF 令牌');
      if (!failSummary.trim()) throw new Error('请填写采集异常说明');
      return failManualObservation(
        item.run_id,
        {
          expected_run_revision: item.revision,
          error_code: failCode,
          error_summary: failSummary.trim(),
        },
        csrfToken,
      );
    },
    onSuccess: async () => {
      setErrorMsg(null);
      onOpenChange(false);
      await onFailed();
    },
    onError: (err) => setErrorMsg(err instanceof Error ? err.message : '标记采集异常失败'),
  });

  return (
    <Dialog
      onOpenChange={(nextOpen) => {
        if (!nextOpen) setErrorMsg(null);
        onOpenChange(nextOpen);
      }}
      open={open}
    >
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>记录采集异常</DialogTitle>
          <DialogDescription>采集失败不等同于产品未被提及，系统将单独记录失败原因。</DialogDescription>
        </DialogHeader>
        {errorMsg && <InlineBanner role="alert" tone="danger">{errorMsg}</InlineBanner>}
        <div className="grid gap-5 md:grid-cols-[minmax(0,1.4fr)_minmax(14rem,1fr)]">
          <div className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="space-y-1.5 text-xs">
                <span className="font-medium text-text-secondary">平台</span>
                <Input readOnly value={`${item.platform_name} · ${item.profile_name}`} />
              </label>
              <label className="space-y-1.5 text-xs">
                <span className="font-medium text-text-secondary">异常类型</span>
                <select
                  aria-label="异常类型"
                  className={selectClass}
                  onChange={(e) => setFailCode(e.target.value as ManualFailCode)}
                  value={failCode}
                >
                  {Object.entries(manualFailLabels).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <label className="block space-y-1.5 text-xs">
              <span className="font-medium text-text-secondary">原问题</span>
              <Textarea className="min-h-16" readOnly value={item.prompt_text} />
            </label>
            <label className="block space-y-1.5 text-xs">
              <span className="font-medium text-text-secondary">
                原因与现场备注 <span className="text-danger">*</span>
              </span>
              <Textarea
                className="min-h-24"
                onChange={(e) => setFailSummary(e.target.value)}
                placeholder="记录异常原因（独立统计，不伪装为未命中）"
                value={failSummary}
              />
            </label>
          </div>

          <Panel className="bg-surface-raised/50 shadow-none" title="统计处理">
            <InlineBanner className="mb-4" tone="warning">
              该记录不会作为“未提及”或“未引用”进入有效分母。
            </InlineBanner>
            <Timeline
              items={[
                { id: 'keep', title: '保留异常原因', description: '用于跟踪日常采样完成情况与平台稳定性。' },
                { id: 'retry', title: '重新安排采样', description: '后续新的查询将保存为独立观测记录。' },
              ]}
            />
          </Panel>
        </div>
        <DialogFooter>
          <Button onClick={() => onOpenChange(false)} type="button" variant="outline">
            取消
          </Button>
          <Button
            disabled={failMutation.isPending}
            onClick={() => failMutation.mutate()}
            type="button"
            variant="destructive"
          >
            {failMutation.isPending ? '保存中…' : '确认标记失败'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
