import { ClipboardPasteIcon, ImageIcon, RefreshCwIcon, Trash2Icon, UploadIcon } from 'lucide-react';

import { InlineBanner } from '@/design-system/feedback/inline-banner';
import { Badge } from '@/design-system/primitives/badge';
import { Button } from '@/design-system/primitives/button';
import {
  candidateStageLabel,
  useDailyChecklistScreenshot,
} from './use-daily-checklist-screenshot';

type Props = {
  csrfToken: string | null;
  requireScreenshot: boolean;
  disabled?: boolean;
  screenshotFileId: string | null;
  onScreenshotChange: (fileId: string | null) => void;
  onBusyChange?: (busy: boolean) => void;
};

export function DailyChecklistScreenshotField({
  csrfToken,
  requireScreenshot,
  disabled = false,
  screenshotFileId,
  onScreenshotChange,
  onBusyChange,
}: Props) {
  const {
    inputRef,
    activeVerified,
    candidateScreenshot,
    validationError,
    inFlight,
    runUpload,
    handleRetryCandidate,
    handleAbandonCandidate,
    handleRemoveVerified,
    handlePaste,
  } = useDailyChecklistScreenshot({
    csrfToken,
    disabled,
    screenshotFileId,
    onScreenshotChange,
    onBusyChange,
  });

  const stageLabel = candidateScreenshot ? candidateStageLabel(candidateScreenshot.stage) : null;

  return (
    <div
      className="space-y-2.5 rounded-[var(--radius-control)] border border-border-subtle bg-surface-raised/40 p-3.5"
      onPaste={handlePaste}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs">
          <ImageIcon aria-hidden="true" className="size-3.5 text-text-secondary" />
          <span className="font-medium text-text-secondary">
            回答现场截图 {requireScreenshot && <span className="text-danger">*</span>}
          </span>
          <Badge variant={requireScreenshot ? 'warning' : 'secondary'}>
            {requireScreenshot ? '当前配置强制截图' : '当前配置可选'}
          </Badge>
        </div>
        {activeVerified && !candidateScreenshot && (
          <Badge variant="success">已校验可提交</Badge>
        )}
        {activeVerified && candidateScreenshot && (
          <Badge variant="warning">存在未完成替换（提交已锁定）</Badge>
        )}
      </div>

      {validationError && (
        <InlineBanner role="alert" tone="danger">
          {validationError}
        </InlineBanner>
      )}

      {activeVerified ? (
        <div className="flex flex-wrap items-start justify-between gap-3 rounded-[var(--radius-control)] border border-border-subtle bg-surface-panel p-2.5">
          <div className="flex min-w-0 items-center gap-3">
            {activeVerified.previewUrl ? (
              <img
                alt="已绑定的观测现场截图预览"
                className="h-16 w-24 shrink-0 rounded border border-border-subtle object-cover"
                src={activeVerified.previewUrl}
              />
            ) : (
              <div className="flex h-16 w-24 shrink-0 items-center justify-center rounded border border-border-subtle bg-surface-raised text-[11px] text-text-muted">
                已上传截图
              </div>
            )}
            <div className="min-w-0 space-y-0.5 text-xs">
              <div className="flex flex-wrap items-center gap-1.5">
                <p className="truncate font-medium text-text-primary">
                  {activeVerified.file?.original_filename ?? '现场截图证据'}
                </p>
                {candidateScreenshot && (
                  <Badge variant="secondary">当前已绑定证据</Badge>
                )}
              </div>
              <p className="text-[11px] text-text-muted">
                {activeVerified.file
                  ? `${(activeVerified.file.size / 1024).toFixed(1)} KB · INTERNAL 留证`
                  : '已完成服务端完整性校验'}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            <Button
              disabled={disabled || inFlight}
              onClick={() => inputRef.current?.click()}
              size="xs"
              type="button"
              variant="outline"
            >
              替换截图
            </Button>
            <Button
              disabled={disabled || inFlight}
              onClick={() => void handleRemoveVerified()}
              size="xs"
              type="button"
              variant="ghost"
            >
              <Trash2Icon aria-hidden="true" className="size-3.5" />
              移除
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-control)] border border-dashed border-border-default bg-surface-panel/70 px-3 py-3 text-xs">
          <div className="space-y-0.5 text-text-muted">
            <p className="font-medium text-text-secondary">
              支持 PNG / JPEG / WEBP（最大 10 MiB），用于证明联网状态与引用位置
            </p>
            <p className="flex items-center gap-1 text-[11px]">
              <ClipboardPasteIcon aria-hidden="true" className="size-3" />
              可点击选择文件，或在此区域直接粘贴（Ctrl+V / ⌘V）截图
            </p>
          </div>
          <Button
            disabled={disabled || inFlight}
            onClick={() => inputRef.current?.click()}
            size="sm"
            type="button"
            variant="outline"
          >
            <UploadIcon aria-hidden="true" className="size-3.5" />
            选择截图文件
          </Button>
        </div>
      )}

      {candidateScreenshot && (
        <div className="space-y-2 rounded-[var(--radius-control)] border border-dashed border-border-strong bg-surface-panel/90 p-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-3">
              {candidateScreenshot.localPreviewUrl ? (
                <img
                  alt="待校验的新截图预览"
                  className="h-14 w-20 shrink-0 rounded border border-border-subtle object-cover opacity-85"
                  src={candidateScreenshot.localPreviewUrl}
                />
              ) : (
                <div className="flex h-14 w-20 shrink-0 items-center justify-center rounded border border-border-subtle bg-surface-raised text-[11px] text-text-muted">
                  新截图
                </div>
              )}
              <div className="min-w-0 space-y-0.5 text-xs">
                <div className="flex flex-wrap items-center gap-1.5">
                  <p className="truncate font-medium text-text-primary">
                    {candidateScreenshot.filename}
                  </p>
                  <Badge variant={candidateScreenshot.stage === 'FAILED' ? 'destructive' : 'info'}>
                    {activeVerified ? '替换中的新文件（尚未生效）' : '待完成上传（尚未生效）'}
                  </Badge>
                </div>
                {stageLabel && (
                  <p aria-live="polite" className="text-[11px] text-primary">
                    {stageLabel}
                  </p>
                )}
              </div>
            </div>
          </div>

          {candidateScreenshot.stage === 'FAILED' && (
            <InlineBanner
              actions={(
                <div className="flex flex-wrap gap-1.5">
                  <Button
                    disabled={inFlight}
                    onClick={() => void handleRetryCandidate()}
                    size="xs"
                    type="button"
                    variant="outline"
                  >
                    <RefreshCwIcon aria-hidden="true" className="size-3" />
                    {!candidateScreenshot.uploadIntentId
                      ? '重试上传'
                      : candidateScreenshot.transferred
                        ? '重试校验'
                        : '核对状态'}
                  </Button>
                  <Button
                    disabled={disabled || inFlight}
                    onClick={() => inputRef.current?.click()}
                    size="xs"
                    type="button"
                    variant="outline"
                  >
                    选择其他截图
                  </Button>
                  <Button
                    disabled={inFlight}
                    onClick={() => void handleAbandonCandidate()}
                    size="xs"
                    type="button"
                    variant="ghost"
                  >
                    {activeVerified ? '放弃替换，保留原截图' : '放弃上传'}
                  </Button>
                </div>
              )}
              role="alert"
              tone="danger"
            >
              {candidateScreenshot.errorMessage ?? '新截图校验失败'}
              {activeVerified ? '（原已绑定截图未被覆盖；请先重试校验、重选或放弃替换后再提交）' : ''}
            </InlineBanner>
          )}
        </div>
      )}

      <input
        ref={inputRef}
        accept="image/png,image/jpeg,image/webp"
        aria-label="上传观测现场截图"
        className="sr-only"
        disabled={disabled || inFlight}
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) void runUpload(file);
        }}
        type="file"
      />
    </div>
  );
}
