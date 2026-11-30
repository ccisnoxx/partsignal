import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ProductMaterialsSection } from './product-materials-section';

const mockGet = vi.fn();
const mockPost = vi.fn();
const mockDelete = vi.fn();
const mockTransferFile = vi.fn();

vi.mock('@/shared/api/client', () => ({
  api: {
    GET: (...args: unknown[]) => mockGet(...args),
    POST: (...args: unknown[]) => mockPost(...args),
    DELETE: (...args: unknown[]) => mockDelete(...args),
  },
}));

vi.mock('@/shared/api/file-transfer', () => ({
  sha256File: vi.fn().mockResolvedValue('f'.repeat(64)),
  transferFile: (...args: unknown[]) => mockTransferFile(...args),
}));

beforeEach(() => {
  mockGet.mockReset();
  mockPost.mockReset();
  mockDelete.mockReset();
  mockTransferFile.mockReset();
  mockTransferFile.mockResolvedValue(undefined);
  mockGet.mockResolvedValue({
    data: { items: [], total: 0 },
    response: new Response(null, { status: 200 }),
  });
});

describe('ProductMaterialsSection staged recovery on attach failure', () => {
  it('retries only attachProductMaterial with same fileId when complete succeeded but attach failed', async () => {
    const productId = '12121212-1212-4121-8121-121212121212';
    const fileId = '34343434-3434-4343-8343-343434343434';
    let attachAttempts = 0;

    mockPost.mockImplementation(async (path: string) => {
      if (path === '/api/v1/files/upload-intents') {
        return {
          data: {
            file: {
              id: fileId,
              category: 'DATASHEET',
              access_level: 'INTERNAL',
              original_filename: 'datasheet.pdf',
              content_type: 'application/pdf',
              size: 1024,
              sha256: 'f'.repeat(64),
              status: 'PENDING',
              created_at: '2026-11-29T08:00:00Z',
            },
            upload: {
              method: 'PUT',
              url: `/api/v1/files/${fileId}/content`,
              headers: { 'Content-Type': 'application/octet-stream' },
              fields: {},
            },
          },
          response: new Response(null, { status: 201 }),
        };
      }
      if (path === '/api/v1/files/{file_id}/complete') {
        return {
          data: {
            id: fileId,
            category: 'DATASHEET',
            access_level: 'INTERNAL',
            original_filename: 'datasheet.pdf',
            content_type: 'application/pdf',
            size: 1024,
            sha256: 'f'.repeat(64),
            status: 'VERIFIED',
            created_at: '2026-11-29T08:00:00Z',
          },
          response: new Response(null, { status: 200 }),
        };
      }
      if (path === '/api/v1/products/{product_id}/materials') {
        attachAttempts += 1;
        if (attachAttempts === 1) {
          return {
            data: undefined,
            error: {
              error: {
                code: 'DEPENDENCY_UNAVAILABLE',
                message: '挂接阶段临时网络故障',
                request_id: 'req-attach-retry-1',
                details: {},
              },
            },
            response: new Response(null, { status: 503 }),
          };
        }
        return {
          data: {
            file_id: fileId,
            display_label: 'Datasheet Rev 1',
            original_filename: 'datasheet.pdf',
            content_type: 'application/pdf',
            size: 1024,
            created_at: '2026-11-29T08:00:01Z',
          },
          response: new Response(null, { status: 201 }),
        };
      }
      return { data: null, response: new Response(null, { status: 404 }) };
    });

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <ProductMaterialsSection
          canOperate
          csrfToken="csrf-material-1234567890123456789012"
          productId={productId}
        />
      </QueryClientProvider>,
    );

    const fileInput = await screen.findByLabelText('上传产品手册文件');
    const pdfFile = new File(['%PDF-1.7'], 'datasheet.pdf', { type: 'application/pdf' });
    fireEvent.change(fileInput, { target: { files: [pdfFile] } });
    fireEvent.change(screen.getByLabelText('资料展示名称'), {
      target: { value: 'Datasheet Rev 1' },
    });

    fireEvent.click(screen.getByRole('button', { name: '上传并挂接' }));

    // 挂接失败后出现“重试挂接”（而非重新上传）
    expect(await screen.findByText(/挂接阶段临时网络故障/)).toBeTruthy();
    const retryAttachBtn = screen.getByRole('button', { name: '重试挂接' });
    fireEvent.click(retryAttachBtn);

    expect(await screen.findByText(/已续做完成并挂接「Datasheet Rev 1」/)).toBeTruthy();

    // 验证只上传/校验了 1 次，但挂接调用了 2 次且使用同一个 fileId
    const intentCalls = mockPost.mock.calls.filter(([p]) => p === '/api/v1/files/upload-intents');
    const completeCalls = mockPost.mock.calls.filter(([p]) => p === '/api/v1/files/{file_id}/complete');
    const attachCalls = mockPost.mock.calls.filter(([p]) => p === '/api/v1/products/{product_id}/materials');
    expect(intentCalls).toHaveLength(1);
    expect(mockTransferFile).toHaveBeenCalledTimes(1);
    expect(completeCalls).toHaveLength(1);
    expect(attachCalls).toHaveLength(2);
    expect((attachCalls[1]![1] as { body: { file_id: string } }).body.file_id).toBe(fileId);
  });
});
