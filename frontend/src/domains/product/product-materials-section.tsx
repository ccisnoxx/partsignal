import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  DownloadIcon,
  FileTextIcon,
  Trash2Icon,
  UploadIcon,
} from 'lucide-react';
import { useRef, useState } from 'react';

import { InlineBanner } from '@/design-system/feedback/inline-banner';
import { Badge } from '@/design-system/primitives/badge';
import { Button } from '@/design-system/primitives/button';
import { Input } from '@/design-system/primitives/input';
import { Skeleton } from '@/design-system/primitives/skeleton';
import { DetailSection } from '@/design-system/workspace/detail-section';
import { sha256File, transferFile } from '@/shared/api/file-transfer';
import {
  abortProductFileUpload,
  attachProductMaterial,
  completeProductFileUpload,
  createProductDatasheetUploadIntent,
  detachProductMaterial,
  getProductFileDownloadUrl,
  productMaterialsQueryOptions,
  productsKeys,
} from './product.api';
import { formatExactProductTime } from './product.model';

const MAX_DATASHEET_BYTES = 50 * 1024 * 1024;
const ALLOWED_MIME_TYPES = new Set([
  'application/pdf',
  'text/plain',
  'text/markdown',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
]);

function inferDatasheetContentType(file: File): string {
  if (file.type && ALLOWED_MIME_TYPES.has(file.type)) return file.type;
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.pdf')) return 'application/pdf';
  if (lower.endsWith('.md') || lower.endsWith('.markdown')) return 'text/markdown';
  if (lower.endsWith('.txt')) return 'text/plain';
  if (lower.endsWith('.docx')) {
    return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  }
  return file.type || 'application/octet-stream';
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function shortMimeLabel(contentType: string): string {
  switch (contentType) {
    case 'application/pdf':
      return 'PDF';
    case 'text/markdown':
      return 'Markdown';
    case 'text/plain':
      return 'TXT';
    case 'application/vnd.openxmlformats-officedocument.wordprocessingml.document':
      return 'DOCX';
    default:
      return contentType;
  }
}

type UploadPhase =
  | 'IDLE'
  | 'HASHING'
  | 'INTENT_CREATED'
  | 'TRANSFERRED'
  | 'COMPLETED'
  | 'ATTACHED';

type PendingUploadRecovery = {
  fileId: string;
  label: string;
  filename: string;
  phase: 'TRANSFERRED' | 'COMPLETED';
};

const phaseLabels: Record<UploadPhase, string | null> = {
  IDLE: null,
  HASHING: '正在计算 SHA-256 摘要…',
  INTENT_CREATED: '正在申请限时上传意图…',
  TRANSFERRED: '正在完成服务端校验…',
  COMPLETED: '正在挂接到产品资料库…',
  ATTACHED: null,
};

type ProductMaterialsSectionProps = {
  canOperate: boolean;
  csrfToken: string | null;
  productId: string;
};

export function ProductMaterialsSection({
  canOperate,
  csrfToken,
  productId,
}: ProductMaterialsSectionProps) {
  const queryClient = useQueryClient();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const materialsQuery = useQuery(productMaterialsQueryOptions(productId));

  const [displayLabel, setDisplayLabel] = useState('');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [uploadPhase, setUploadPhase] = useState<UploadPhase>('IDLE');
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [pendingRecovery, setPendingRecovery] = useState<PendingUploadRecovery | null>(null);
  const [actionMessage, setActionMessage] = useState<string | null>(null);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);

  const uploadMutation = useMutation({
    mutationFn: async () => {
      if (!selectedFile) throw new Error('请先选择要上传的产品手册或规格书文件');
      if (!csrfToken) throw new Error('缺少会话安全令牌，无法上传资料');
      if (selectedFile.size > MAX_DATASHEET_BYTES) {
        throw new Error('单个产品资料附件不得超过 50 MB');
      }
      const contentType = inferDatasheetContentType(selectedFile);
      if (!ALLOWED_MIME_TYPES.has(contentType)) {
        throw new Error('仅支持 PDF、Markdown（.md）、纯文本（.txt）或 DOCX 文档');
      }

      setUploadError(null);
      setActionMessage(null);
      setUploadPhase('HASHING');
      const sha256 = await sha256File(selectedFile);

      setUploadPhase('INTENT_CREATED');
      const intent = await createProductDatasheetUploadIntent(
        {
          original_filename: selectedFile.name,
          content_type: contentType,
          size: selectedFile.size,
          sha256,
        },
        csrfToken,
      );

      try {
        await transferFile(selectedFile, intent, csrfToken);
      } catch (err) {
        await abortProductFileUpload(intent.file.id, csrfToken).catch(() => undefined);
        throw err;
      }

      const label = displayLabel.trim() || selectedFile.name;
      setUploadPhase('TRANSFERRED');
      setPendingRecovery({
        fileId: intent.file.id,
        label,
        filename: selectedFile.name,
        phase: 'TRANSFERRED',
      });
      await completeProductFileUpload(intent.file.id, csrfToken);

      setUploadPhase('COMPLETED');
      setPendingRecovery({
        fileId: intent.file.id,
        label,
        filename: selectedFile.name,
        phase: 'COMPLETED',
      });
      return attachProductMaterial(
        productId,
        { file_id: intent.file.id, display_label: label },
        csrfToken,
      );
    },
    onSuccess: async (attached) => {
      setSelectedFile(null);
      setDisplayLabel('');
      setPendingRecovery(null);
      setUploadPhase('ATTACHED');
      setUploadError(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
      setActionMessage(`已上传并挂接附件「${attached.display_label || attached.original_filename}」。`);
      await queryClient.invalidateQueries({ queryKey: productsKeys.materials(productId) });
    },
    onError: (err) => {
      setUploadPhase('IDLE');
      setUploadError(err instanceof Error ? err.message : '上传产品资料附件失败');
    },
  });

  const retryRecoveryMutation = useMutation({
    mutationFn: async () => {
      if (!pendingRecovery) throw new Error('没有待续做的上传文件');
      if (!csrfToken) throw new Error('缺少会话安全令牌，无法续做挂接');
      setUploadError(null);
      const { fileId, label, filename, phase } = pendingRecovery;
      if (phase === 'TRANSFERRED') {
        setUploadPhase('TRANSFERRED');
        await completeProductFileUpload(fileId, csrfToken);
        setPendingRecovery({ fileId, label, filename, phase: 'COMPLETED' });
      }
      setUploadPhase('COMPLETED');
      return attachProductMaterial(
        productId,
        { file_id: fileId, display_label: label },
        csrfToken,
      );
    },
    onSuccess: async (attached) => {
      setPendingRecovery(null);
      setSelectedFile(null);
      setDisplayLabel('');
      setUploadPhase('ATTACHED');
      if (fileInputRef.current) fileInputRef.current.value = '';
      setActionMessage(`已续做完成并挂接「${attached.display_label || attached.original_filename}」。`);
      await queryClient.invalidateQueries({ queryKey: productsKeys.materials(productId) });
    },
    onError: (err) => {
      setUploadPhase('IDLE');
      setUploadError(err instanceof Error ? err.message : '重试挂接失败');
    },
  });

  const detachMutation = useMutation({
    mutationFn: (fileId: string) => detachProductMaterial(productId, fileId, csrfToken),
    onSuccess: async () => {
      setUploadError(null);
      setActionMessage('已解除该附件与当前产品的挂接。');
      await queryClient.invalidateQueries({ queryKey: productsKeys.materials(productId) });
    },
    onError: (err) => {
      setUploadError(err instanceof Error ? err.message : '移除产品资料附件失败');
    },
  });

  async function handleDownload(fileId: string, filename: string) {
    setDownloadingId(fileId);
    setUploadError(null);
    try {
      const signed = await getProductFileDownloadUrl(fileId);
      const anchor = document.createElement('a');
      anchor.href = signed.url;
      anchor.target = '_blank';
      anchor.rel = 'noreferrer';
      anchor.download = filename;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : '获取下载链接失败');
    } finally {
      setDownloadingId(null);
    }
  }

  const items = materialsQuery.data?.items ?? [];
  const isBusy = uploadMutation.isPending || retryRecoveryMutation.isPending;
  const currentStageLabel = phaseLabels[uploadPhase];

  return (
    <DetailSection
      description="集中挂接规格书、应用笔记与技术手册（PDF / Markdown / TXT / DOCX，单个不超过 50 MB）；附件默认标记 INTERNAL，不自动发送给外部 AI。"
      title="产品手册与附件"
    >
      <div className="space-y-4">
        {actionMessage && (
          <InlineBanner
            actions={(
              <Button size="xs" type="button" variant="ghost" onClick={() => setActionMessage(null)}>
                关闭
              </Button>
            )}
            role="status"
            tone="success"
          >
            {actionMessage}
          </InlineBanner>
        )}

        {uploadError && (
          <InlineBanner
            actions={pendingRecovery ? (
              <div className="flex flex-wrap items-center gap-1.5">
                <Button
                  disabled={isBusy}
                  size="xs"
                  type="button"
                  variant="outline"
                  onClick={() => retryRecoveryMutation.mutate()}
                >
                  {retryRecoveryMutation.isPending
                    ? '处理中…'
                    : pendingRecovery.phase === 'COMPLETED'
                      ? '重试挂接'
                      : '重试校验并挂接'}
                </Button>
                <Button
                  disabled={isBusy}
                  size="xs"
                  type="button"
                  variant="ghost"
                  onClick={() => {
                    setPendingRecovery(null);
                    setUploadError(null);
                  }}
                >
                  放弃续做
                </Button>
              </div>
            ) : undefined}
            role="alert"
            tone="danger"
          >
            <div className="space-y-0.5">
              <p>{uploadError}</p>
              {pendingRecovery && (
                <p className="text-[11px] opacity-90">
                  {pendingRecovery.phase === 'COMPLETED'
                    ? `文件「${pendingRecovery.label}」已完成服务端校验，可直接点击“重试挂接”，无需重新上传字节。`
                    : `文件「${pendingRecovery.label}」已完成字节传输，可直接点击“重试校验并挂接”。`}
                </p>
              )}
            </div>
          </InlineBanner>
        )}

        {canOperate && (
          <div className="grid gap-3 rounded-[var(--radius-panel)] border border-border-subtle bg-surface-raised/70 p-4 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] md:items-end">
            <label className="block space-y-1.5 text-[13px]">
              <span className="font-medium text-text-primary">选择规格书或资料文件</span>
              <input
                ref={fileInputRef}
                accept=".pdf,.md,.markdown,.txt,.docx,application/pdf,text/plain,text/markdown,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                aria-label="上传产品手册文件"
                className="block w-full cursor-pointer rounded-[var(--radius-control)] border border-border-default bg-surface-panel px-2.5 py-1.5 text-xs text-text-primary file:mr-2.5 file:rounded file:border-0 file:bg-surface-selected file:px-2.5 file:py-1 file:text-xs file:font-medium file:text-primary"
                disabled={isBusy}
                type="file"
                onChange={(e) => {
                  const file = e.target.files?.[0] ?? null;
                  setSelectedFile(file);
                  setPendingRecovery(null);
                  setUploadError(null);
                  if (file && !displayLabel) {
                    setDisplayLabel(file.name.replace(/\.[^.]+$/, ''));
                  }
                }}
              />
            </label>

            <label className="block space-y-1.5 text-[13px]">
              <span className="font-medium text-text-primary">资料展示名称（可选）</span>
              <Input
                aria-label="资料展示名称"
                disabled={isBusy}
                placeholder="例如：Datasheet Rev 2.1（选型参数）"
                value={displayLabel}
                onChange={(e) => setDisplayLabel(e.target.value)}
              />
            </label>

            <Button
              disabled={!selectedFile || isBusy}
              type="button"
              onClick={() => uploadMutation.mutate()}
            >
              <UploadIcon aria-hidden="true" className="size-4" />
              {isBusy ? (currentStageLabel ?? '上传中…') : '上传并挂接'}
            </Button>
          </div>
        )}

        {materialsQuery.isPending ? (
          <div className="space-y-2">
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
          </div>
        ) : materialsQuery.isError ? (
          <InlineBanner
            actions={(
              <Button size="xs" type="button" variant="outline" onClick={() => void materialsQuery.refetch()}>
                重试
              </Button>
            )}
            role="alert"
            tone="danger"
          >
            {materialsQuery.error instanceof Error ? materialsQuery.error.message : '加载产品资料附件失败'}
          </InlineBanner>
        ) : items.length === 0 ? (
          <div className="rounded-[var(--radius-control)] border border-dashed border-border-default bg-surface-raised/40 px-4 py-6 text-center text-[13px] text-text-muted">
            暂无已挂接产品手册或规格书附件。
          </div>
        ) : (
          <div className="overflow-x-auto rounded-[var(--radius-control)] border border-border-subtle">
            <table className="ps-table w-full text-left">
              <thead>
                <tr>
                  <th>资料名称</th>
                  <th>格式</th>
                  <th>大小</th>
                  <th>挂接时间</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>
                {items.map((item) => (
                  <tr key={item.file_id}>
                    <td>
                      <div className="flex items-start gap-2">
                        <FileTextIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-primary" />
                        <div className="min-w-0">
                          <p className="font-medium text-text-primary">
                            {item.display_label || item.original_filename}
                          </p>
                          {item.display_label && item.display_label !== item.original_filename && (
                            <p className="break-all font-mono text-xs text-text-muted">
                              {item.original_filename}
                            </p>
                          )}
                        </div>
                      </div>
                    </td>
                    <td className="whitespace-nowrap">
                      <Badge variant="secondary">{shortMimeLabel(item.content_type)}</Badge>
                    </td>
                    <td className="whitespace-nowrap font-mono text-xs text-text-secondary tabular-nums">
                      {formatFileSize(item.size)}
                    </td>
                    <td className="whitespace-nowrap text-xs text-text-secondary tabular-nums">
                      {formatExactProductTime(item.created_at)}
                    </td>
                    <td className="whitespace-nowrap">
                      <div className="flex items-center gap-1.5">
                        <Button
                          disabled={downloadingId === item.file_id}
                          size="xs"
                          type="button"
                          variant="outline"
                          onClick={() => void handleDownload(item.file_id, item.original_filename)}
                        >
                          <DownloadIcon aria-hidden="true" className="size-3.5" />
                          {downloadingId === item.file_id ? '获取中…' : '下载'}
                        </Button>
                        {canOperate && (
                          <Button
                            disabled={detachMutation.isPending}
                            size="xs"
                            type="button"
                            variant="ghost"
                            onClick={() => detachMutation.mutate(item.file_id)}
                          >
                            <Trash2Icon aria-hidden="true" className="size-3.5" />
                            移除
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </DetailSection>
  );
}
