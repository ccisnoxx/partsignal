import { ClipboardPasteIcon, ImageIcon, RefreshCwIcon, Trash2Icon, UploadIcon } from 'lucide-react';
import { useEffect, useRef, useState, type ClipboardEvent } from 'react';

import { InlineBanner } from '@/design-system/feedback/inline-banner';
import { Badge } from '@/design-system/primitives/badge';
import { Button } from '@/design-system/primitives/button';
import { sha256File, transferFile } from '@/shared/api/file-transfer';
import type { components } from '@/shared/api/generated/schema';
import {
  abortChecklistFileUpload,
  completeChecklistFileUpload,
  createChecklistScreenshotIntent,
  getChecklistFileRecord,
} from './daily-checklist.api';

type FileRecord = components['schemas']['FileRecord'];

const ALLOWED_SCREENSHOT_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);
const MAX_SCREENSHOT_BYTES = 10 * 1024 * 1024;

type UploadPhase = 'IDLE' | 'HASHING' | 'UPLOADING' | 'COMPLETING' | 'ABORTING' | 'VERIFIED' | 'FAILED';

type PendingUpload = {
  fileId: string;
  filename: string;
  transferred: boolean;
  previewUrl: string | null;
};

type Props = {
  csrfToken: string | null;
  requireScreenshot: boolean;
  disabled?: boolean;
  screenshotFileId: string | null;
  onScreenshotChange: (fileId: string | null) => void;
  onBusyChange?: (busy: boolean) => void;
};

function validateScreenshotFile(file: File): string | null {
  if (!ALLOWED_SCREENSHOT_TYPES.has(file.type)) {
    return '截图仅支持 PNG、JPEG 或 WEBP 格式';
  }
  if (file.size === 0 || file.size > MAX_SCREENSHOT_BYTES) {
    return '截图大小必须大于 0 且不超过 10 MiB';
  }
  return null;
}

function normalizePastedFile(file: File): File {
  if (file.name) return file;
  const ext = file.type === 'image/jpeg' ? 'jpg' : file.type === 'image/webp' ? 'webp' : 'png';
  return new File([file], `geo-screenshot-${Date.now()}.${ext}`, { type: file.type });
}

export function DailyChecklistScreenshotField({
  csrfToken,
  requireScreenshot,
  disabled = false,
  screenshotFileId,
  onScreenshotChange,
  onBusyChange,
}: Props) {
  const inputRef = useRef<HTMLInputElement>(null);
  const objectUrlRef = useRef<string | null>(null);
  const [phase, setPhase] = useState<UploadPhase>(screenshotFileId ? 'VERIFIED' : 'IDLE');
  const [verifiedFile, setVerifiedFile] = useState<FileRecord | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [pending, setPending] = useState<PendingUpload | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const busy = phase === 'HASHING' || phase === 'UPLOADING' || phase === 'COMPLETING' || phase === 'ABORTING';

  useEffect(() => {
    onBusyChange?.(busy || Boolean(pending));
  }, [busy, pending, onBusyChange]);

  useEffect(() => {
    return () => {
      if (objectUrlRef.current) {
        URL.revokeObjectURL(objectUrlRef.current);
        objectUrlRef.current = null;
      }
    };
  }, []);

  function replacePreviewUrl(nextUrl: string | null) {
    if (objectUrlRef.current && objectUrlRef.current !== nextUrl) {
      URL.revokeObjectURL(objectUrlRef.current);
    }
    objectUrlRef.current = nextUrl;
    setPreviewUrl(nextUrl);
  }

  async function runUpload(rawFile: File) {
    if (disabled || busy) return;
    if (!csrfToken) {
      setErrorMsg('缺少会话安全令牌，无法上传截图');
      return;
    }
    const file = normalizePastedFile(rawFile);
    const issue = validateScreenshotFile(file);
    if (issue) {
      setErrorMsg(issue);
      return;
    }

    setErrorMsg(null);
    const nextPreview = typeof URL.createObjectURL === 'function' ? URL.createObjectURL(file) : null;
    replacePreviewUrl(nextPreview);

    let activePending: PendingUpload | null = null;
    try {
      setPhase('HASHING');
      onBusyChange?.(true);
      const sha256 = await sha256File(file);

      setPhase('UPLOADING');
      const intent = await createChecklistScreenshotIntent(
        {
          category: 'OPERATION_SCREENSHOT',
          access_level: 'INTERNAL',
          original_filename: file.name,
          content_type: file.type,
          size: file.size,
          sha256,
        },
        csrfToken,
      );
      activePending = {
        fileId: intent.file.id,
        filename: file.name,
        transferred: false,
        previewUrl: nextPreview,
      };
      setPending(activePending);

      await transferFile(file, intent, csrfToken);
      activePending = { ...activePending, transferred: true };
      setPending(activePending);

      setPhase('COMPLETING');
      const completed = await completeChecklistFileUpload(intent.file.id, csrfToken);
      if (completed.status !== 'VERIFIED') {
        throw new Error('截图尚未通过服务端可信校验，不能提交');
      }
      setPending(null);
      setVerifiedFile(completed);
      setPhase('VERIFIED');
      onBusyChange?.(false);
      onScreenshotChange(completed.id);
    } catch (err) {
      setPhase('FAILED');
      setErrorMsg(err instanceof Error ? err.message : '截图上传失败，请核对后重试');
      if (activePending) {
        setPending(activePending);
        onBusyChange?.(true);
      } else {
        replacePreviewUrl(null);
        onBusyChange?.(false);
      }
    } finally {
      if (inputRef.current) inputRef.current.value = '';
    }
  }

  async function handleRetryVerify() {
    if (!pending || !csrfToken || busy) return;
    setErrorMsg(null);
    try {
      setPhase('COMPLETING');
      onBusyChange?.(true);
      const canonical = await getChecklistFileRecord(pending.fileId);
      if (canonical.status === 'VERIFIED') {
        setPending(null);
        setVerifiedFile(canonical);
        setPhase('VERIFIED');
        onBusyChange?.(false);
        onScreenshotChange(canonical.id);
        return;
      }
      if (canonical.status !== 'PENDING') {
        setPending(null);
        setPhase('IDLE');
        replacePreviewUrl(null);
        onBusyChange?.(false);
        setErrorMsg('该次截图上传已终止，请重新选择或粘贴截图');
        return;
      }
      const completed = await completeChecklistFileUpload(pending.fileId, csrfToken);
      if (completed.status !== 'VERIFIED') {
        throw new Error('截图尚未通过服务端校验');
      }
      setPending(null);
      setVerifiedFile(completed);
      setPhase('VERIFIED');
      onBusyChange?.(false);
      onScreenshotChange(completed.id);
    } catch (err) {
      setPhase('FAILED');
      onBusyChange?.(true);
      setErrorMsg(err instanceof Error ? err.message : '重试截图校验失败');
    }
  }

  async function handleAbandonPending() {
    if (!pending || !csrfToken || busy) return;
    setErrorMsg(null);
    try {
      setPhase('ABORTING');
      onBusyChange?.(true);
      await abortChecklistFileUpload(pending.fileId, csrfToken).catch(() => undefined);
      setPending(null);
      setPhase(screenshotFileId ? 'VERIFIED' : 'IDLE');
      onBusyChange?.(false);
      if (!screenshotFileId) replacePreviewUrl(null);
    } catch (err) {
      setPhase('FAILED');
      onBusyChange?.(true);
      setErrorMsg(err instanceof Error ? err.message : '放弃上传失败');
    }
  }

  function handleRemoveVerified() {
    if (disabled || busy) return;
    setVerifiedFile(null);
    setPending(null);
    setErrorMsg(null);
    setPhase('IDLE');
    replacePreviewUrl(null);
    onScreenshotChange(null);
  }

  function handlePaste(event: ClipboardEvent<HTMLDivElement>) {
    if (disabled || busy || pending) return;
    const items = event.clipboardData?.items;
    if (!items) return;
    for (const item of Array.from(items)) {
      if (item.kind === 'file' && item.type.startsWith('image/')) {
        const file = item.getAsFile();
        if (file) {
          event.preventDefault();
          void runUpload(file);
          return;
        }
      }
    }
  }

  const stageLabel =
    phase === 'HASHING'
      ? '正在计算截图摘要…'
      : phase === 'UPLOADING'
        ? '正在上传截图…'
        : phase === 'COMPLETING'
          ? '正在校验截图完整性…'
          : phase === 'ABORTING'
            ? '正在取消未完成上传…'
            : null;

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
        {screenshotFileId && (
          <Badge variant="success">已校验可提交</Badge>
        )}
      </div>

      {errorMsg && (
        <InlineBanner
          actions={
            pending ? (
              <div className="flex flex-wrap gap-1.5">
                <Button
                  disabled={busy}
                  onClick={() => void handleRetryVerify()}
                  size="xs"
                  type="button"
                  variant="outline"
                >
                  <RefreshCwIcon aria-hidden="true" className="size-3" />
                  {pending.transferred ? '重试校验' : '核对状态'}
                </Button>
                <Button
                  disabled={busy}
                  onClick={() => void handleAbandonPending()}
                  size="xs"
                  type="button"
                  variant="ghost"
                >
                  放弃上传
                </Button>
              </div>
            ) : undefined
          }
          role="alert"
          tone="danger"
        >
          {errorMsg}
        </InlineBanner>
      )}

      {stageLabel && (
        <p aria-live="polite" className="text-xs text-primary">
          {stageLabel}
        </p>
      )}

      {screenshotFileId ? (
        <div className="flex flex-wrap items-start justify-between gap-3 rounded-[var(--radius-control)] border border-border-subtle bg-surface-panel p-2.5">
          <div className="flex min-w-0 items-center gap-3">
            {previewUrl ? (
              <img
                alt="已上传的观测现场截图预览"
                className="h-16 w-24 shrink-0 rounded border border-border-subtle object-cover"
                src={previewUrl}
              />
            ) : (
              <div className="flex h-16 w-24 shrink-0 items-center justify-center rounded border border-border-subtle bg-surface-raised text-[11px] text-text-muted">
                已上传截图
              </div>
            )}
            <div className="min-w-0 space-y-0.5 text-xs">
              <p className="truncate font-medium text-text-primary">
                {verifiedFile?.original_filename ?? '现场截图证据'}
              </p>
              <p className="text-[11px] text-text-muted">
                {verifiedFile
                  ? `${(verifiedFile.size / 1024).toFixed(1)} KB · INTERNAL 留证`
                  : '已完成服务端完整性校验'}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            <Button
              disabled={disabled || busy}
              onClick={() => inputRef.current?.click()}
              size="xs"
              type="button"
              variant="outline"
            >
              替换截图
            </Button>
            <Button
              disabled={disabled || busy}
              onClick={handleRemoveVerified}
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
            disabled={disabled || busy || Boolean(pending)}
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

      <input
        ref={inputRef}
        accept="image/png,image/jpeg,image/webp"
        aria-label="上传观测现场截图"
        className="sr-only"
        disabled={disabled || busy || Boolean(pending)}
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) void runUpload(file);
        }}
        type="file"
      />
    </div>
  );
}
