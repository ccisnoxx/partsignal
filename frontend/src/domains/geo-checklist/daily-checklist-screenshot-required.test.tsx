import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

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
});
