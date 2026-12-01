import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { sha256File, transferFile } from '@/shared/api/file-transfer';
import type { DailyChecklistItem } from './daily-checklist.api';
import { DailyChecklistCapture } from './daily-checklist-capture';

const mockPost = vi.fn();
const mockGet = vi.fn();

vi.mock('@/shared/api/client', () => ({
  api: {
    GET: (...args: unknown[]) => mockGet(...args),
    POST: (...args: unknown[]) => mockPost(...args),
  },
}));

vi.mock('@/shared/api/file-transfer', () => ({
  sha256File: vi.fn().mockResolvedValue('a'.repeat(64)),
  transferFile: vi.fn().mockResolvedValue(undefined),
}));

const mockSha256File = vi.mocked(sha256File);
const mockTransferFile = vi.mocked(transferFile);

const screenshotItem: DailyChecklistItem = {
  run_id: '11111111-1111-4111-8111-111111111111',
  batch_id: '22222222-2222-4222-8222-222222222222',
  plan_id: null,
  plan_name: '核心基线-每日豆包',
  prompt_variant_id: '33333333-3333-4333-8333-333333333333',
  prompt_text: '工业控制用低功耗运放有哪些选择？',
  prompt_category: 'NATURAL_DEMAND',
  prompt_priority: 'CORE',
  collection_profile_id: '44444444-4444-4444-8444-444444444444',
  profile_name: '豆包网页端',
  platform_name: '豆包',
  web_search_policy: 'REQUIRED',
  require_screenshot: true,
  status: 'PENDING',
  revision: 0,
  entry_kind: 'PLAN_STANDARD',
  is_backfill: false,
  backfill_source: null,
  assignee_id: null,
  assignee_name: '日常运营',
  target_article_publication_id: null,
  effective_at: '2026-11-29T08:00:00Z',
  collected_at: null,
  query_modified: false,
  error_code: null,
  error_summary: null,
  has_answer: false,
  has_brand_or_product_mention: null,
  linked_article_count: 0,
  pending_candidate_link_count: 0,
};

beforeEach(() => {
  mockPost.mockReset();
  mockGet.mockReset();
  mockSha256File.mockReset();
  mockSha256File.mockResolvedValue('a'.repeat(64));
  mockTransferFile.mockReset();
  mockTransferFile.mockResolvedValue(undefined);
});

describe('DailyChecklistCapture screenshot contract & stable idempotency key', () => {
  it('blocks submission until screenshot is uploaded/verified and reuses Idempotency-Key on retry', async () => {
    const fileId = '55555555-5555-4555-8555-555555555555';
    let submitAttempts = 0;

    mockPost.mockImplementation(async (path: string) => {
      if (path === '/api/v1/files/upload-intents') {
        return {
          data: {
            file: {
              id: fileId,
              category: 'OPERATION_SCREENSHOT',
              access_level: 'INTERNAL',
              original_filename: 'doubao.png',
              content_type: 'image/png',
              size: 128,
              sha256: 'a'.repeat(64),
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
            category: 'OPERATION_SCREENSHOT',
            access_level: 'INTERNAL',
            original_filename: 'doubao.png',
            content_type: 'image/png',
            size: 128,
            sha256: 'a'.repeat(64),
            status: 'VERIFIED',
            created_at: '2026-11-29T08:00:00Z',
          },
          response: new Response(null, { status: 200 }),
        };
      }
      if (path === '/api/v1/geo/observation-runs/{run_id}/manual-submit') {
        submitAttempts += 1;
        if (submitAttempts === 1) {
          throw new Error('网络超时，响应丢失');
        }
        return {
          data: {
            run_id: screenshotItem.run_id,
            answer_snapshot_id: '66666666-6666-4666-8666-666666666666',
            answer_sha256: 'b'.repeat(64),
            run_revision: 1,
            draft_revision: 0,
            collected_at: '2026-11-29T12:00:00Z',
            submitted_at: '2026-11-29T12:01:00Z',
            collection_status: 'COLLECTED',
            run_status: 'NEEDS_REVIEW',
            analysis_dispatch: 'SYNC_NEEDS_REVIEW',
          },
          response: new Response(null, { status: 201 }),
        };
      }
      return { data: null, response: new Response(null, { status: 404 }) };
    });

    const onCompleted = vi.fn().mockResolvedValue(undefined);
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <DailyChecklistCapture
          csrfToken="csrf-token-123456789012345678901234"
          item={screenshotItem}
          onClose={vi.fn()}
          onCompleted={onCompleted}
        />
      </QueryClientProvider>,
    );

    expect(screen.getByText('当前配置强制截图')).toBeTruthy();

    fireEvent.change(screen.getByLabelText(/实际回答原文/), {
      target: { value: '推荐参考 PartSignal PS-OPA2333。' },
    });

    const saveButton = screen.getByRole('button', { name: '保存为待判断' }) as HTMLButtonElement;
    expect(saveButton.disabled).toBe(true);

    const fileInput = screen.getByLabelText('上传观测现场截图');
    const pngFile = new File([new Uint8Array([137, 80, 78, 71])], 'doubao.png', {
      type: 'image/png',
    });
    fireEvent.change(fileInput, { target: { files: [pngFile] } });

    expect(await screen.findByText('已校验可提交')).toBeTruthy();
    expect(saveButton.disabled).toBe(false);

    // 第一次提交模拟网络超时
    fireEvent.click(saveButton);
    expect(await screen.findByText('网络超时，响应丢失')).toBeTruthy();

    // 重试提交应使用完全相同的 Idempotency-Key 并携带 screenshot_file_id
    fireEvent.click(saveButton);
    await waitFor(() => expect(onCompleted).toHaveBeenCalledWith('NEEDS_REVIEW'));

    const submitCalls = mockPost.mock.calls.filter(
      ([path]) => path === '/api/v1/geo/observation-runs/{run_id}/manual-submit',
    );
    expect(submitCalls).toHaveLength(2);
    const firstOptions = submitCalls[0]![1] as {
      params: { header: Record<string, string> };
      body: Record<string, unknown>;
    };
    const secondOptions = submitCalls[1]![1] as {
      params: { header: Record<string, string> };
      body: Record<string, unknown>;
    };
    expect(firstOptions.params.header['Idempotency-Key']).toBe(
      secondOptions.params.header['Idempotency-Key'],
    );
    expect(secondOptions.body.screenshot_file_id).toBe(fileId);
    expect((secondOptions.body.inline_review as { confirm_all: boolean }).confirm_all).toBe(false);
  });

  it('keeps verified preview A intact and blocks submit when replacement B fails, then restores A on abandon', async () => {
    const fileIdA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const fileIdB = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    const createdUrls: string[] = [];
    const revokedUrls: string[] = [];
    const createUrlSpy = vi
      .spyOn(URL, 'createObjectURL')
      .mockImplementation((blob: Blob | MediaSource) => {
        const name = blob instanceof File ? blob.name : 'unknown';
        const url = `blob:mock/${name}`;
        createdUrls.push(url);
        return url;
      });
    const revokeUrlSpy = vi.spyOn(URL, 'revokeObjectURL').mockImplementation((url: string) => {
      revokedUrls.push(url);
    });

    try {
      let intentCalls = 0;
      const abortedIds: string[] = [];

      mockPost.mockImplementation(async (path: string, opts?: { params?: { path?: { file_id?: string } } }) => {
        if (path === '/api/v1/files/upload-intents') {
          intentCalls += 1;
          const id = intentCalls === 1 ? fileIdA : fileIdB;
          const original_filename = intentCalls === 1 ? 'evidence-a.png' : 'evidence-b.png';
          return {
            data: {
              file: {
                id,
                category: 'OPERATION_SCREENSHOT',
                access_level: 'INTERNAL',
                original_filename,
                content_type: 'image/png',
                size: 256,
                sha256: 'a'.repeat(64),
                status: 'PENDING',
                created_at: '2026-11-29T08:00:00Z',
              },
              upload: {
                method: 'PUT',
                url: `/api/v1/files/${id}/content`,
                headers: { 'Content-Type': 'application/octet-stream' },
                fields: {},
              },
            },
            response: new Response(null, { status: 201 }),
          };
        }
        if (path === '/api/v1/files/{file_id}/complete') {
          const targetId = opts?.params?.path?.file_id;
          if (targetId === fileIdB) {
            return {
              data: undefined,
              error: { error: { message: '截图 B 服务端完整性校验失败' } },
              response: new Response(null, { status: 422 }),
            };
          }
          return {
            data: {
              id: fileIdA,
              category: 'OPERATION_SCREENSHOT',
              access_level: 'INTERNAL',
              original_filename: 'evidence-a.png',
              content_type: 'image/png',
              size: 256,
              sha256: 'a'.repeat(64),
              status: 'VERIFIED',
              created_at: '2026-11-29T08:00:00Z',
            },
            response: new Response(null, { status: 200 }),
          };
        }
        if (path === '/api/v1/files/{file_id}/abort') {
          const targetId = opts?.params?.path?.file_id ?? '';
          abortedIds.push(targetId);
          return {
            data: {
              id: targetId,
              category: 'OPERATION_SCREENSHOT',
              access_level: 'INTERNAL',
              original_filename: 'evidence-b.png',
              content_type: 'image/png',
              size: 256,
              sha256: 'a'.repeat(64),
              status: 'ABORTED',
              created_at: '2026-11-29T08:00:00Z',
            },
            response: new Response(null, { status: 200 }),
          };
        }
        if (path === '/api/v1/geo/observation-runs/{run_id}/manual-submit') {
          return {
            data: {
              run_id: screenshotItem.run_id,
              answer_snapshot_id: '66666666-6666-4666-8666-666666666666',
              answer_sha256: 'b'.repeat(64),
              run_revision: 1,
              draft_revision: 0,
              collected_at: '2026-11-29T12:00:00Z',
              submitted_at: '2026-11-29T12:01:00Z',
              collection_status: 'COLLECTED',
              run_status: 'NEEDS_REVIEW',
              analysis_dispatch: 'SYNC_NEEDS_REVIEW',
            },
            response: new Response(null, { status: 201 }),
          };
        }
        return { data: null, response: new Response(null, { status: 404 }) };
      });

      const onCompleted = vi.fn().mockResolvedValue(undefined);
      const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      render(
        <QueryClientProvider client={qc}>
          <DailyChecklistCapture
            csrfToken="csrf-token-123456789012345678901234"
            item={screenshotItem}
            onClose={vi.fn()}
            onCompleted={onCompleted}
          />
        </QueryClientProvider>,
      );

      fireEvent.change(screen.getByLabelText(/实际回答原文/), {
        target: { value: '推荐关注 PartSignal 运放。' },
      });

      const fileInput = screen.getByLabelText('上传观测现场截图');
      const saveButton = screen.getByRole('button', { name: '保存为待判断' }) as HTMLButtonElement;

      // 1. 上传截图 A 并完成校验
      fireEvent.change(fileInput, {
        target: {
          files: [new File([new Uint8Array([1, 2, 3])], 'evidence-a.png', { type: 'image/png' })],
        },
      });
      expect(await screen.findByText('已校验可提交')).toBeTruthy();
      const verifiedImg = screen.getByAltText('已绑定的观测现场截图预览') as HTMLImageElement;
      expect(verifiedImg.getAttribute('src')).toBe('blob:mock/evidence-a.png');
      expect(saveButton.disabled).toBe(false);

      // 2. 选择新截图 B 替换，但 B 校验失败
      fireEvent.change(fileInput, {
        target: {
          files: [new File([new Uint8Array([4, 5, 6])], 'evidence-b.png', { type: 'image/png' })],
        },
      });
      expect(await screen.findByText(/截图 B 服务端完整性校验失败/)).toBeTruthy();

      // 已绑定截图 A 的预览必须保持为 A 且未被 revoke；候替换 B 独立展示且提交按钮被锁定
      expect(
        (screen.getByAltText('已绑定的观测现场截图预览') as HTMLImageElement).getAttribute('src'),
      ).toBe('blob:mock/evidence-a.png');
      expect(
        (screen.getByAltText('待校验的新截图预览') as HTMLImageElement).getAttribute('src'),
      ).toBe('blob:mock/evidence-b.png');
      expect(revokedUrls).not.toContain('blob:mock/evidence-a.png');
      expect(saveButton.disabled).toBe(true);

      // 3. 放弃替换后，中止 B 意图、释放 B 预览、恢复干净的 A 预览并允许提交 A
      fireEvent.click(screen.getByRole('button', { name: '放弃替换，保留原截图' }));
      expect(await screen.findByText('已校验可提交')).toBeTruthy();
      expect(abortedIds).toEqual([fileIdB]);
      expect(revokedUrls).toContain('blob:mock/evidence-b.png');
      expect(revokedUrls).not.toContain('blob:mock/evidence-a.png');
      expect(screen.queryByAltText('待校验的新截图预览')).toBeNull();
      expect(
        (screen.getByAltText('已绑定的观测现场截图预览') as HTMLImageElement).getAttribute('src'),
      ).toBe('blob:mock/evidence-a.png');
      expect(saveButton.disabled).toBe(false);

      fireEvent.click(saveButton);
      await waitFor(() => expect(onCompleted).toHaveBeenCalledWith('NEEDS_REVIEW'));
      const submitCall = mockPost.mock.calls.find(
        ([path]) => path === '/api/v1/geo/observation-runs/{run_id}/manual-submit',
      );
      expect(submitCall).toBeTruthy();
      expect((submitCall![1] as { body: { screenshot_file_id: string } }).body.screenshot_file_id).toBe(
        fileIdA,
      );
    } finally {
      createUrlSpy.mockRestore();
      revokeUrlSpy.mockRestore();
    }
  });

  it('aborts failed replacement intent B before uploading new file C, then promotes C preview and fileId', async () => {
    const fileIdA = '11111111-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const fileIdB = '22222222-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    const fileIdC = '33333333-cccc-4ccc-8ccc-cccccccccccc';
    const callOrder: string[] = [];
    const revokedUrls: string[] = [];
    const createUrlSpy = vi
      .spyOn(URL, 'createObjectURL')
      .mockImplementation((blob: Blob | MediaSource) => {
        const name = blob instanceof File ? blob.name : 'unknown';
        return `blob:mock/${name}`;
      });
    const revokeUrlSpy = vi.spyOn(URL, 'revokeObjectURL').mockImplementation((url: string) => {
      revokedUrls.push(url);
    });

    try {
      let intentCount = 0;
      const ids = [fileIdA, fileIdB, fileIdC];
      const names = ['shot-a.png', 'shot-b.png', 'shot-c.png'];

      mockPost.mockImplementation(
        async (
          path: string,
          opts?: { params?: { path?: { file_id?: string } }; body?: { original_filename?: string } },
        ) => {
          if (path === '/api/v1/files/upload-intents') {
            const idx = intentCount++;
            const id = ids[idx]!;
            const original_filename = opts?.body?.original_filename ?? names[idx]!;
            callOrder.push(`intent:${original_filename}`);
            return {
              data: {
                file: {
                  id,
                  category: 'OPERATION_SCREENSHOT',
                  access_level: 'INTERNAL',
                  original_filename,
                  content_type: 'image/png',
                  size: 320,
                  sha256: 'a'.repeat(64),
                  status: 'PENDING',
                  created_at: '2026-11-29T08:00:00Z',
                },
                upload: {
                  method: 'PUT',
                  url: `/api/v1/files/${id}/content`,
                  headers: { 'Content-Type': 'application/octet-stream' },
                  fields: {},
                },
              },
              response: new Response(null, { status: 201 }),
            };
          }
          if (path === '/api/v1/files/{file_id}/complete') {
            const targetId = opts?.params?.path?.file_id ?? '';
            if (targetId === fileIdB) {
              return {
                data: undefined,
                error: { error: { message: '截图 B 校验失败' } },
                response: new Response(null, { status: 422 }),
              };
            }
            const original_filename = targetId === fileIdA ? 'shot-a.png' : 'shot-c.png';
            return {
              data: {
                id: targetId,
                category: 'OPERATION_SCREENSHOT',
                access_level: 'INTERNAL',
                original_filename,
                content_type: 'image/png',
                size: 320,
                sha256: 'a'.repeat(64),
                status: 'VERIFIED',
                created_at: '2026-11-29T08:00:00Z',
              },
              response: new Response(null, { status: 200 }),
            };
          }
          if (path === '/api/v1/files/{file_id}/abort') {
            const targetId = opts?.params?.path?.file_id ?? '';
            callOrder.push(`abort:${targetId}`);
            return {
              data: {
                id: targetId,
                category: 'OPERATION_SCREENSHOT',
                access_level: 'INTERNAL',
                original_filename: 'shot-b.png',
                content_type: 'image/png',
                size: 320,
                sha256: 'a'.repeat(64),
                status: 'ABORTED',
                created_at: '2026-11-29T08:00:00Z',
              },
              response: new Response(null, { status: 200 }),
            };
          }
          if (path === '/api/v1/geo/observation-runs/{run_id}/manual-submit') {
            return {
              data: {
                run_id: screenshotItem.run_id,
                answer_snapshot_id: '77777777-7777-4777-8777-777777777777',
                answer_sha256: 'c'.repeat(64),
                run_revision: 1,
                draft_revision: 0,
                collected_at: '2026-11-29T12:00:00Z',
                submitted_at: '2026-11-29T12:01:00Z',
                collection_status: 'COLLECTED',
                run_status: 'NEEDS_REVIEW',
                analysis_dispatch: 'SYNC_NEEDS_REVIEW',
              },
              response: new Response(null, { status: 201 }),
            };
          }
          return { data: null, response: new Response(null, { status: 404 }) };
        },
      );

      const onCompleted = vi.fn().mockResolvedValue(undefined);
      const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      render(
        <QueryClientProvider client={qc}>
          <DailyChecklistCapture
            csrfToken="csrf-token-123456789012345678901234"
            item={screenshotItem}
            onClose={vi.fn()}
            onCompleted={onCompleted}
          />
        </QueryClientProvider>,
      );

      fireEvent.change(screen.getByLabelText(/实际回答原文/), {
        target: { value: '推荐关注 PartSignal 运放。' },
      });

      const fileInput = screen.getByLabelText('上传观测现场截图');
      const saveButton = screen.getByRole('button', { name: '保存为待判断' }) as HTMLButtonElement;

      // 上传 A 成功
      fireEvent.change(fileInput, {
        target: { files: [new File([new Uint8Array([1])], 'shot-a.png', { type: 'image/png' })] },
      });
      expect(await screen.findByText('已校验可提交')).toBeTruthy();

      // 替换 B 失败
      fireEvent.change(fileInput, {
        target: { files: [new File([new Uint8Array([2])], 'shot-b.png', { type: 'image/png' })] },
      });
      expect(await screen.findByText(/截图 B 校验失败/)).toBeTruthy();
      expect(saveButton.disabled).toBe(true);

      // 直接选择新文件 C：必须先中止 B 的上传意图，再发起 C 的上传意图并切换预览与 fileId
      fireEvent.change(fileInput, {
        target: { files: [new File([new Uint8Array([3])], 'shot-c.png', { type: 'image/png' })] },
      });
      expect(await screen.findByText('已校验可提交')).toBeTruthy();
      expect(callOrder).toEqual([
        'intent:shot-a.png',
        'intent:shot-b.png',
        `abort:${fileIdB}`,
        'intent:shot-c.png',
      ]);
      expect(
        (screen.getByAltText('已绑定的观测现场截图预览') as HTMLImageElement).getAttribute('src'),
      ).toBe('blob:mock/shot-c.png');
      expect(revokedUrls).toContain('blob:mock/shot-b.png');
      expect(revokedUrls).toContain('blob:mock/shot-a.png');
      expect(saveButton.disabled).toBe(false);

      fireEvent.click(saveButton);
      await waitFor(() => expect(onCompleted).toHaveBeenCalledWith('NEEDS_REVIEW'));
      const submitCall = mockPost.mock.calls.find(
        ([path]) => path === '/api/v1/geo/observation-runs/{run_id}/manual-submit',
      );
      expect((submitCall![1] as { body: { screenshot_file_id: string } }).body.screenshot_file_id).toBe(
        fileIdC,
      );
    } finally {
      createUrlSpy.mockRestore();
      revokeUrlSpy.mockRestore();
    }
  });

  it('keeps verified preview A and blocks submit when replacement B fails before upload intent creation', async () => {
    const fileIdA = '44444444-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const revokedUrls: string[] = [];
    const createUrlSpy = vi
      .spyOn(URL, 'createObjectURL')
      .mockImplementation((blob: Blob | MediaSource) => {
        const name = blob instanceof File ? blob.name : 'unknown';
        return `blob:mock/${name}`;
      });
    const revokeUrlSpy = vi.spyOn(URL, 'revokeObjectURL').mockImplementation((url: string) => {
      revokedUrls.push(url);
    });

    try {
      let intentAttempts = 0;
      mockPost.mockImplementation(async (path: string) => {
        if (path === '/api/v1/files/upload-intents') {
          intentAttempts += 1;
          if (intentAttempts === 2) {
            return {
              data: undefined,
              error: { error: { message: '对象存储服务暂不可用' } },
              response: new Response(null, { status: 503 }),
            };
          }
          return {
            data: {
              file: {
                id: fileIdA,
                category: 'OPERATION_SCREENSHOT',
                access_level: 'INTERNAL',
                original_filename: 'origin-a.png',
                content_type: 'image/png',
                size: 200,
                sha256: 'a'.repeat(64),
                status: 'PENDING',
                created_at: '2026-11-29T08:00:00Z',
              },
              upload: {
                method: 'PUT',
                url: `/api/v1/files/${fileIdA}/content`,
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
              id: fileIdA,
              category: 'OPERATION_SCREENSHOT',
              access_level: 'INTERNAL',
              original_filename: 'origin-a.png',
              content_type: 'image/png',
              size: 200,
              sha256: 'a'.repeat(64),
              status: 'VERIFIED',
              created_at: '2026-11-29T08:00:00Z',
            },
            response: new Response(null, { status: 200 }),
          };
        }
        return { data: null, response: new Response(null, { status: 404 }) };
      });

      const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      render(
        <QueryClientProvider client={qc}>
          <DailyChecklistCapture
            csrfToken="csrf-token-123456789012345678901234"
            item={screenshotItem}
            onClose={vi.fn()}
            onCompleted={vi.fn().mockResolvedValue(undefined)}
          />
        </QueryClientProvider>,
      );

      fireEvent.change(screen.getByLabelText(/实际回答原文/), {
        target: { value: '推荐关注 PartSignal 运放。' },
      });

      const fileInput = screen.getByLabelText('上传观测现场截图');
      const saveButton = screen.getByRole('button', { name: '保存为待判断' }) as HTMLButtonElement;

      fireEvent.change(fileInput, {
        target: { files: [new File([new Uint8Array([1])], 'origin-a.png', { type: 'image/png' })] },
      });
      expect(await screen.findByText('已校验可提交')).toBeTruthy();

      fireEvent.change(fileInput, {
        target: { files: [new File([new Uint8Array([2])], 'failed-b.png', { type: 'image/png' })] },
      });
      expect(await screen.findByText(/对象存储服务暂不可用/)).toBeTruthy();
      expect(
        (screen.getByAltText('已绑定的观测现场截图预览') as HTMLImageElement).getAttribute('src'),
      ).toBe('blob:mock/origin-a.png');
      expect(saveButton.disabled).toBe(true);
      expect(screen.getByRole('button', { name: '重试上传' })).toBeTruthy();

      fireEvent.click(screen.getByRole('button', { name: '放弃替换，保留原截图' }));
      expect(await screen.findByText('已校验可提交')).toBeTruthy();
      expect(
        mockPost.mock.calls.filter(([path]) => path === '/api/v1/files/{file_id}/abort'),
      ).toHaveLength(0);
      expect(revokedUrls).toContain('blob:mock/failed-b.png');
      expect(revokedUrls).not.toContain('blob:mock/origin-a.png');
      expect(saveButton.disabled).toBe(false);
    } finally {
      createUrlSpy.mockRestore();
      revokeUrlSpy.mockRestore();
    }
  });

  it('aborts old intent and re-transfers bytes from local File when retrying after transferFile failure', async () => {
    const fileId1 = '77777777-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const fileId2 = '88888888-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    const callOrder: string[] = [];
    let intentCount = 0;

    mockTransferFile
      .mockImplementationOnce(async () => {
        callOrder.push('transfer:1:fail');
        throw new Error('对象存储传输中断');
      })
      .mockImplementationOnce(async () => {
        callOrder.push('transfer:2:ok');
      });

    mockPost.mockImplementation(
      async (path: string, opts?: { params?: { path?: { file_id?: string } } }) => {
        if (path === '/api/v1/files/upload-intents') {
          intentCount += 1;
          const id = intentCount === 1 ? fileId1 : fileId2;
          callOrder.push(`intent:${id}`);
          return {
            data: {
              file: {
                id,
                category: 'OPERATION_SCREENSHOT',
                access_level: 'INTERNAL',
                original_filename: 'retry-shot.png',
                content_type: 'image/png',
                size: 256,
                sha256: 'a'.repeat(64),
                status: 'PENDING',
                created_at: '2026-11-29T08:00:00Z',
              },
              upload: {
                method: 'PUT',
                url: `/api/v1/files/${id}/content`,
                headers: { 'Content-Type': 'application/octet-stream' },
                fields: {},
              },
            },
            response: new Response(null, { status: 201 }),
          };
        }
        if (path === '/api/v1/files/{file_id}/abort') {
          const targetId = opts?.params?.path?.file_id ?? '';
          callOrder.push(`abort:${targetId}`);
          return {
            data: {
              id: targetId,
              category: 'OPERATION_SCREENSHOT',
              access_level: 'INTERNAL',
              original_filename: 'retry-shot.png',
              content_type: 'image/png',
              size: 256,
              sha256: 'a'.repeat(64),
              status: 'ABORTED',
              created_at: '2026-11-29T08:00:00Z',
            },
            response: new Response(null, { status: 200 }),
          };
        }
        if (path === '/api/v1/files/{file_id}/complete') {
          const targetId = opts?.params?.path?.file_id ?? '';
          callOrder.push(`complete:${targetId}`);
          return {
            data: {
              id: targetId,
              category: 'OPERATION_SCREENSHOT',
              access_level: 'INTERNAL',
              original_filename: 'retry-shot.png',
              content_type: 'image/png',
              size: 256,
              sha256: 'a'.repeat(64),
              status: 'VERIFIED',
              created_at: '2026-11-29T08:00:00Z',
            },
            response: new Response(null, { status: 200 }),
          };
        }
        return { data: null, response: new Response(null, { status: 404 }) };
      },
    );

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <DailyChecklistCapture
          csrfToken="csrf-token-123456789012345678901234"
          item={screenshotItem}
          onClose={vi.fn()}
          onCompleted={vi.fn().mockResolvedValue(undefined)}
        />
      </QueryClientProvider>,
    );

    const fileInput = screen.getByLabelText('上传观测现场截图');
    fireEvent.change(fileInput, {
      target: { files: [new File([new Uint8Array([9, 8, 7])], 'retry-shot.png', { type: 'image/png' })] },
    });

    expect(await screen.findByText(/对象存储传输中断/)).toBeTruthy();
    const retryBtn = screen.getByRole('button', { name: '重试上传' });
    fireEvent.click(retryBtn);

    expect(await screen.findByText('已校验可提交')).toBeTruthy();
    expect(callOrder).toEqual([
      `intent:${fileId1}`,
      'transfer:1:fail',
      `abort:${fileId1}`,
      `intent:${fileId2}`,
      'transfer:2:ok',
      `complete:${fileId2}`,
    ]);
    expect(mockTransferFile).toHaveBeenCalledTimes(2);
  });

  it('best-effort aborts unfinished pending upload intent when component unmounts', async () => {
    const pendingFileId = '99999999-cccc-4ccc-8ccc-cccccccccccc';
    const abortedIds: string[] = [];

    mockTransferFile.mockRejectedValueOnce(new Error('传输超时'));
    mockPost.mockImplementation(
      async (path: string, opts?: { params?: { path?: { file_id?: string } } }) => {
        if (path === '/api/v1/files/upload-intents') {
          return {
            data: {
              file: {
                id: pendingFileId,
                category: 'OPERATION_SCREENSHOT',
                access_level: 'INTERNAL',
                original_filename: 'orphan-shot.png',
                content_type: 'image/png',
                size: 128,
                sha256: 'a'.repeat(64),
                status: 'PENDING',
                created_at: '2026-11-29T08:00:00Z',
              },
              upload: {
                method: 'PUT',
                url: `/api/v1/files/${pendingFileId}/content`,
                headers: { 'Content-Type': 'application/octet-stream' },
                fields: {},
              },
            },
            response: new Response(null, { status: 201 }),
          };
        }
        if (path === '/api/v1/files/{file_id}/abort') {
          const targetId = opts?.params?.path?.file_id ?? '';
          abortedIds.push(targetId);
          return {
            data: {
              id: targetId,
              category: 'OPERATION_SCREENSHOT',
              access_level: 'INTERNAL',
              original_filename: 'orphan-shot.png',
              content_type: 'image/png',
              size: 128,
              sha256: 'a'.repeat(64),
              status: 'ABORTED',
              created_at: '2026-11-29T08:00:00Z',
            },
            response: new Response(null, { status: 200 }),
          };
        }
        return { data: null, response: new Response(null, { status: 404 }) };
      },
    );

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const view = render(
      <QueryClientProvider client={qc}>
        <DailyChecklistCapture
          csrfToken="csrf-token-123456789012345678901234"
          item={screenshotItem}
          onClose={vi.fn()}
          onCompleted={vi.fn().mockResolvedValue(undefined)}
        />
      </QueryClientProvider>,
    );

    fireEvent.change(screen.getByLabelText('上传观测现场截图'), {
      target: { files: [new File([new Uint8Array([1, 2])], 'orphan-shot.png', { type: 'image/png' })] },
    });
    expect(await screen.findByText(/传输超时/)).toBeTruthy();

    view.unmount();
    await waitFor(() => expect(abortedIds).toEqual([pendingFileId]));
  });

  it('treats 404 on abort and status lookup as already gone so user can abandon failed upload instead of deadlocking', async () => {
    const expiredId = '99999999-9999-4999-8999-999999999999';
    mockTransferFile.mockRejectedValueOnce(new Error('上传中断'));
    mockGet.mockResolvedValue({
      data: undefined,
      error: { error: { code: 'NOT_FOUND', message: '文件不存在' } },
      response: new Response(null, { status: 404 }),
    });
    mockPost.mockImplementation(async (path: string) => {
      if (path === '/api/v1/files/upload-intents') {
        return {
          data: {
            file: {
              id: expiredId,
              category: 'OPERATION_SCREENSHOT',
              access_level: 'INTERNAL',
              original_filename: 'expired.png',
              content_type: 'image/png',
              size: 64,
              sha256: 'a'.repeat(64),
              status: 'PENDING',
              created_at: '2026-11-29T08:00:00Z',
            },
            upload_url: 'http://127.0.0.1:19001/upload/expired',
            upload_method: 'PUT',
            upload_headers: {},
            expires_at: '2026-11-29T09:00:00Z',
          },
          response: new Response(null, { status: 201 }),
        };
      }
      if (path === '/api/v1/files/{file_id}/abort') {
        return {
          data: undefined,
          error: { error: { code: 'NOT_FOUND', message: '上传意图已过期清理' } },
          response: new Response(null, { status: 404 }),
        };
      }
      return { data: null, response: new Response(null, { status: 404 }) };
    });

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <DailyChecklistCapture
          csrfToken="csrf-token-123456789012345678901234"
          item={screenshotItem}
          onClose={vi.fn()}
          onCompleted={vi.fn().mockResolvedValue(undefined)}
        />
      </QueryClientProvider>,
    );

    fireEvent.change(screen.getByLabelText('上传观测现场截图'), {
      target: { files: [new File([new Uint8Array([1, 2])], 'expired.png', { type: 'image/png' })] },
    });
    expect(await screen.findByText(/上传中断/)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '放弃上传' }));
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: '放弃上传' })).toBeNull();
    });
  });
});
