import { useEffect, useRef, useState, type ClipboardEvent } from 'react';

import { sha256File, transferFile } from '@/shared/api/file-transfer';
import type { components } from '@/shared/api/generated/schema';
import {
  ChecklistApiError,
  abortChecklistFileUpload,
  completeChecklistFileUpload,
  createChecklistScreenshotIntent,
  getChecklistFileRecord,
} from './daily-checklist.api';

type FileRecord = components['schemas']['FileRecord'];

const ALLOWED_SCREENSHOT_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);
const MAX_SCREENSHOT_BYTES = 10 * 1024 * 1024;

export type CandidateStage = 'HASHING' | 'UPLOADING' | 'COMPLETING' | 'ABORTING' | 'FAILED';

export type VerifiedScreenshot = {
  fileId: string;
  file: FileRecord | null;
  previewUrl: string | null;
};

export type CandidateScreenshot = {
  file: File;
  filename: string;
  localPreviewUrl: string | null;
  uploadIntentId: string | null;
  transferred: boolean;
  stage: CandidateStage;
  errorMessage: string | null;
};

type UseDailyChecklistScreenshotArgs = {
  csrfToken: string | null;
  disabled: boolean;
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

async function abortIntentIfNeeded(intentId: string, csrfToken: string): Promise<void> {
  try {
    const aborted = await abortChecklistFileUpload(intentId, csrfToken);
    if (aborted.status !== 'ABORTED') {
      throw new Error('服务端尚未确认中止上一次截图上传');
    }
  } catch (abortErr) {
    // 404 说明该 PENDING 意图已被清理或不存在，视为已终结放行，防止全操作死锁。
    if (abortErr instanceof ChecklistApiError && abortErr.status === 404) {
      return;
    }
    try {
      const canonical = await getChecklistFileRecord(intentId);
      if (canonical.status !== 'PENDING') {
        return;
      }
    } catch (lookupErr) {
      if (lookupErr instanceof ChecklistApiError && lookupErr.status === 404) {
        return;
      }
    }
    throw abortErr instanceof Error ? abortErr : new Error('中止未完成截图上传失败');
  }
}

export function candidateStageLabel(stage: CandidateStage): string | null {
  if (stage === 'HASHING') return '正在计算截图摘要…';
  if (stage === 'UPLOADING') return '正在上传截图…';
  if (stage === 'COMPLETING') return '正在校验截图完整性…';
  if (stage === 'ABORTING') return '正在取消未完成上传…';
  return null;
}

export function useDailyChecklistScreenshot({
  csrfToken,
  disabled,
  screenshotFileId,
  onScreenshotChange,
  onBusyChange,
}: UseDailyChecklistScreenshotArgs) {
  const inputRef = useRef<HTMLInputElement>(null);
  const verifiedObjectUrlRef = useRef<string | null>(null);
  const candidateObjectUrlRef = useRef<string | null>(null);
  const pendingIntentIdRef = useRef<string | null>(null);
  const csrfTokenRef = useRef<string | null>(csrfToken);
  const uploadSeqRef = useRef(0);
  const mountedRef = useRef(true);

  const [verifiedScreenshot, setVerifiedScreenshot] = useState<VerifiedScreenshot | null>(() =>
    screenshotFileId ? { fileId: screenshotFileId, file: null, previewUrl: null } : null,
  );
  const [candidateScreenshot, setCandidateScreenshot] = useState<CandidateScreenshot | null>(null);
  const [validationError, setValidationError] = useState<string | null>(null);

  // 已验证预览严格绑定当前生效的 screenshotFileId，防止候选替换失败后出现图文不一致。
  const activeVerified: VerifiedScreenshot | null = screenshotFileId
    ? verifiedScreenshot?.fileId === screenshotFileId
      ? verifiedScreenshot
      : { fileId: screenshotFileId, file: null, previewUrl: null }
    : null;

  const inFlight = candidateScreenshot !== null && candidateScreenshot.stage !== 'FAILED';
  const hasBlockingCandidate = candidateScreenshot !== null;

  useEffect(() => {
    csrfTokenRef.current = csrfToken;
  }, [csrfToken]);

  useEffect(() => {
    onBusyChange?.(hasBlockingCandidate);
  }, [hasBlockingCandidate, onBusyChange]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      const pendingIntentId = pendingIntentIdRef.current;
      const token = csrfTokenRef.current;
      pendingIntentIdRef.current = null;
      if (pendingIntentId && token) {
        // 组件卸载时尽力中止尚未完成的 PENDING 意图，避免遗留孤儿待校验文件。
        void abortChecklistFileUpload(pendingIntentId, token).catch(() => {});
      }
      if (verifiedObjectUrlRef.current) {
        URL.revokeObjectURL(verifiedObjectUrlRef.current);
        verifiedObjectUrlRef.current = null;
      }
      if (candidateObjectUrlRef.current) {
        URL.revokeObjectURL(candidateObjectUrlRef.current);
        candidateObjectUrlRef.current = null;
      }
    };
  }, []);

  function setCandidateObjectUrl(nextUrl: string | null) {
    if (candidateObjectUrlRef.current && candidateObjectUrlRef.current !== nextUrl) {
      URL.revokeObjectURL(candidateObjectUrlRef.current);
    }
    candidateObjectUrlRef.current = nextUrl;
  }

  function clearCandidateState() {
    pendingIntentIdRef.current = null;
    setCandidateObjectUrl(null);
    setCandidateScreenshot(null);
    onBusyChange?.(false);
  }

  function promoteCandidateToVerified(completed: FileRecord, candidatePreviewUrl: string | null) {
    pendingIntentIdRef.current = null;
    if (verifiedObjectUrlRef.current && verifiedObjectUrlRef.current !== candidatePreviewUrl) {
      URL.revokeObjectURL(verifiedObjectUrlRef.current);
    }
    if (candidateObjectUrlRef.current === candidatePreviewUrl) {
      candidateObjectUrlRef.current = null;
    }
    verifiedObjectUrlRef.current = candidatePreviewUrl;
    setVerifiedScreenshot({
      fileId: completed.id,
      file: completed,
      previewUrl: candidatePreviewUrl,
    });
    setCandidateScreenshot(null);
    setValidationError(null);
    onBusyChange?.(false);
    onScreenshotChange(completed.id);
  }

  async function runUpload(rawFile: File) {
    if (disabled || inFlight) return;
    if (!csrfToken) {
      setValidationError('缺少会话安全令牌，无法上传截图');
      return;
    }
    const file = normalizePastedFile(rawFile);
    const issue = validateScreenshotFile(file);
    if (issue) {
      setValidationError(issue);
      if (inputRef.current) inputRef.current.value = '';
      return;
    }

    setValidationError(null);
    const seq = ++uploadSeqRef.current;

    // 选择另一个文件前，先中止上一个尚未完成的上传意图，不遗留孤儿 PENDING 文件。
    const previousCandidate = candidateScreenshot;
    if (previousCandidate?.uploadIntentId) {
      setCandidateScreenshot({ ...previousCandidate, stage: 'ABORTING', errorMessage: null });
      onBusyChange?.(true);
      try {
        await abortIntentIfNeeded(previousCandidate.uploadIntentId, csrfToken);
        if (pendingIntentIdRef.current === previousCandidate.uploadIntentId) {
          pendingIntentIdRef.current = null;
        }
      } catch (err) {
        if (!mountedRef.current || seq !== uploadSeqRef.current) return;
        setCandidateScreenshot({
          ...previousCandidate,
          stage: 'FAILED',
          errorMessage:
            err instanceof Error
              ? `中止上一次上传意图失败：${err.message}`
              : '中止上一次截图上传意图失败，请先放弃或重试校验',
        });
        onBusyChange?.(true);
        if (inputRef.current) inputRef.current.value = '';
        return;
      }
      if (!mountedRef.current || seq !== uploadSeqRef.current) return;
    }

    const nextPreview = typeof URL.createObjectURL === 'function' ? URL.createObjectURL(file) : null;
    setCandidateObjectUrl(nextPreview);

    let currentCandidate: CandidateScreenshot = {
      file,
      filename: file.name,
      localPreviewUrl: nextPreview,
      uploadIntentId: null,
      transferred: false,
      stage: 'HASHING',
      errorMessage: null,
    };
    setCandidateScreenshot(currentCandidate);
    onBusyChange?.(true);

    try {
      const sha256 = await sha256File(file);
      if (!mountedRef.current || seq !== uploadSeqRef.current) return;

      currentCandidate = { ...currentCandidate, stage: 'UPLOADING' };
      setCandidateScreenshot(currentCandidate);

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
      if (!mountedRef.current || seq !== uploadSeqRef.current) {
        const token = csrfTokenRef.current ?? csrfToken;
        if (token) {
          void abortChecklistFileUpload(intent.file.id, token).catch(() => {});
        }
        return;
      }

      pendingIntentIdRef.current = intent.file.id;
      currentCandidate = {
        ...currentCandidate,
        uploadIntentId: intent.file.id,
        transferred: false,
      };
      setCandidateScreenshot(currentCandidate);

      await transferFile(file, intent, csrfToken);
      if (!mountedRef.current || seq !== uploadSeqRef.current) return;

      currentCandidate = { ...currentCandidate, transferred: true, stage: 'COMPLETING' };
      setCandidateScreenshot(currentCandidate);

      const completed = await completeChecklistFileUpload(intent.file.id, csrfToken);
      if (!mountedRef.current || seq !== uploadSeqRef.current) return;

      if (completed.status !== 'VERIFIED') {
        throw new Error('截图尚未通过服务端可信校验，不能提交');
      }
      promoteCandidateToVerified(completed, nextPreview);
    } catch (err) {
      if (!mountedRef.current || seq !== uploadSeqRef.current) return;
      setCandidateScreenshot({
        ...currentCandidate,
        stage: 'FAILED',
        errorMessage: err instanceof Error ? err.message : '截图上传失败，请核对后重试',
      });
      onBusyChange?.(true);
    } finally {
      if (inputRef.current) inputRef.current.value = '';
    }
  }

  async function handleRetryCandidate() {
    if (disabled || !candidateScreenshot || !csrfToken || inFlight) return;
    // 意图尚未创建，或字节传输未完成（transferFile 失败）：先中止旧意图，再基于本地 File 重建意图并重新传输。
    if (!candidateScreenshot.uploadIntentId || !candidateScreenshot.transferred) {
      await runUpload(candidateScreenshot.file);
      return;
    }

    const intentId = candidateScreenshot.uploadIntentId;
    const previewToPromote = candidateScreenshot.localPreviewUrl;
    const seq = ++uploadSeqRef.current;
    setValidationError(null);
    setCandidateScreenshot({ ...candidateScreenshot, stage: 'COMPLETING', errorMessage: null });
    onBusyChange?.(true);

    try {
      const canonical = await getChecklistFileRecord(intentId);
      if (!mountedRef.current || seq !== uploadSeqRef.current) return;

      if (canonical.status === 'VERIFIED') {
        promoteCandidateToVerified(canonical, previewToPromote);
        return;
      }
      if (canonical.status !== 'PENDING') {
        clearCandidateState();
        setValidationError(
          activeVerified
            ? '该次替换上传已终止，当前仍保留原已校验截图，请重新选择或粘贴截图'
            : '该次截图上传已终止，请重新选择或粘贴截图',
        );
        return;
      }
      const completed = await completeChecklistFileUpload(intentId, csrfToken);
      if (!mountedRef.current || seq !== uploadSeqRef.current) return;

      if (completed.status !== 'VERIFIED') {
        throw new Error('截图尚未通过服务端校验');
      }
      promoteCandidateToVerified(completed, previewToPromote);
    } catch (err) {
      if (!mountedRef.current || seq !== uploadSeqRef.current) return;
      setCandidateScreenshot({
        ...candidateScreenshot,
        stage: 'FAILED',
        errorMessage: err instanceof Error ? err.message : '重试截图校验失败',
      });
      onBusyChange?.(true);
    }
  }

  async function handleAbandonCandidate() {
    if (disabled || !candidateScreenshot || inFlight) return;
    setValidationError(null);

    if (!candidateScreenshot.uploadIntentId) {
      clearCandidateState();
      return;
    }
    if (!csrfToken) {
      setCandidateScreenshot({
        ...candidateScreenshot,
        stage: 'FAILED',
        errorMessage: '缺少会话安全令牌，无法中止上传',
      });
      return;
    }

    const seq = ++uploadSeqRef.current;
    setCandidateScreenshot({ ...candidateScreenshot, stage: 'ABORTING', errorMessage: null });
    onBusyChange?.(true);
    try {
      await abortIntentIfNeeded(candidateScreenshot.uploadIntentId, csrfToken);
      if (pendingIntentIdRef.current === candidateScreenshot.uploadIntentId) {
        pendingIntentIdRef.current = null;
      }
      if (!mountedRef.current || seq !== uploadSeqRef.current) return;
      clearCandidateState();
    } catch (err) {
      if (!mountedRef.current || seq !== uploadSeqRef.current) return;
      setCandidateScreenshot({
        ...candidateScreenshot,
        stage: 'FAILED',
        errorMessage: err instanceof Error ? err.message : '放弃上传失败',
      });
      onBusyChange?.(true);
    }
  }

  async function handleRemoveVerified() {
    if (disabled || inFlight) return;
    if (candidateScreenshot?.uploadIntentId) {
      if (!csrfToken) {
        setValidationError('缺少会话安全令牌，请先处理未完成的替换截图');
        return;
      }
      const seq = ++uploadSeqRef.current;
      setCandidateScreenshot({ ...candidateScreenshot, stage: 'ABORTING', errorMessage: null });
      onBusyChange?.(true);
      try {
        await abortIntentIfNeeded(candidateScreenshot.uploadIntentId, csrfToken);
        if (pendingIntentIdRef.current === candidateScreenshot.uploadIntentId) {
          pendingIntentIdRef.current = null;
        }
        if (!mountedRef.current || seq !== uploadSeqRef.current) return;
      } catch (err) {
        if (!mountedRef.current || seq !== uploadSeqRef.current) return;
        setCandidateScreenshot({
          ...candidateScreenshot,
          stage: 'FAILED',
          errorMessage: err instanceof Error ? err.message : '中止替换上传失败，暂不可移除原截图',
        });
        onBusyChange?.(true);
        return;
      }
    }

    setCandidateObjectUrl(null);
    setCandidateScreenshot(null);
    if (verifiedObjectUrlRef.current) {
      URL.revokeObjectURL(verifiedObjectUrlRef.current);
      verifiedObjectUrlRef.current = null;
    }
    setVerifiedScreenshot(null);
    setValidationError(null);
    onBusyChange?.(false);
    onScreenshotChange(null);
  }

  function handlePaste(event: ClipboardEvent<HTMLDivElement>) {
    if (disabled || inFlight) return;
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

  return {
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
  };
}
