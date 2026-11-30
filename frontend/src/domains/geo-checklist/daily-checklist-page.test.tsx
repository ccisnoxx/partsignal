import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { DailyChecklistPage } from './daily-checklist-page';

const mockGet = vi.fn();
const mockPost = vi.fn();

vi.mock('@/shared/api/client', () => ({
  api: {
    GET: (...args: unknown[]) => mockGet(...args),
    POST: (...args: unknown[]) => mockPost(...args),
    PATCH: vi.fn(),
  },
}));

const promptId = '00000000-0000-0000-0000-000000000003';
const profileId = '00000000-0000-0000-0000-000000000004';

beforeEach(() => {
  mockGet.mockReset();
  mockPost.mockReset();
  mockGet.mockResolvedValue({
    data: {
      target_date: '2026-11-28',
      timezone: 'Asia/Shanghai',
      summary: {
        planned_total: 2,
        completed_count: 1,
        pending_count: 1,
        needs_review_count: 0,
        failed_count: 0,
        cancelled_count: 0,
      },
      items: [
        {
          run_id: '00000000-0000-0000-0000-000000000001',
          batch_id: '00000000-0000-0000-0000-000000000002',
          plan_id: null,
          plan_name: '核心基线-每日豆包',
          prompt_variant_id: promptId,
          prompt_text: '工业控制用低功耗运放有哪些选择？',
          prompt_category: 'NATURAL_DEMAND',
          prompt_priority: 'CORE',
          collection_profile_id: profileId,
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
          effective_at: '2026-11-28T08:00:00Z',
          collected_at: null,
          query_modified: false,
          error_code: null,
          error_summary: null,
          has_answer: false,
          has_brand_or_product_mention: null,
          linked_article_count: 0,
          pending_candidate_link_count: 0,
        },
      ],
      core_plans: [],
      profiles: [
        {
          id: profileId,
          label: '豆包 · 豆包网页端',
          meta: 'REQUIRED',
          require_screenshot: true,
        },
      ],
      prompts: [
        {
          id: promptId,
          label: '工业控制用低功耗运放有哪些选择？',
          meta: 'NATURAL_DEMAND:CORE',
        },
      ],
      users: [],
      publications: [],
    },
    response: new Response(null, { status: 200 }),
  });
});

describe('DailyChecklistPage', () => {
  it('renders checklist summary and routes pending row action to recoverable manual-entry URL', async () => {
    const onOpenRunEntry = vi.fn();
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <DailyChecklistPage
          csrfToken="csrf-1c-token-1234567890123456789012"
          onOpenRunEntry={onOpenRunEntry}
        />
      </QueryClientProvider>,
    );
    expect(await screen.findByText('工业控制用低功耗运放有哪些选择？')).toBeTruthy();
    expect(screen.getByText('豆包')).toBeTruthy();
    const startBtn = screen.getByRole('button', { name: '开始录入' });
    expect(startBtn).toBeTruthy();
    expect(screen.getByRole('button', { name: '生成今日清单' })).toBeTruthy();

    fireEvent.click(startBtn);
    expect(onOpenRunEntry).toHaveBeenCalledWith('00000000-0000-0000-0000-000000000001');
  });

  it('uses two-stage direct observation with stable Idempotency-Key and navigates to run manual-entry route', async () => {
    let attempts = 0;
    const directRunId = '00000000-0000-4000-8000-000000000099';
    const onOpenRunEntry = vi.fn();
    mockPost.mockImplementation(async (path: string) => {
      if (path === '/api/v1/geo/direct-observations') {
        attempts += 1;
        if (attempts === 1) {
          throw new Error('直录响应超时');
        }
        return {
          data: {
            batch_id: '00000000-0000-4000-8000-000000000098',
            run_id: directRunId,
            entry_kind: 'BACKFILL',
            is_backfill: true,
            run_status: 'PENDING',
            citation_links: [],
          },
          response: new Response(null, { status: 201 }),
        };
      }
      return { data: null, response: new Response(null, { status: 404 }) };
    });

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <DailyChecklistPage
          csrfToken="csrf-1c-token-1234567890123456789012"
          onOpenRunEntry={onOpenRunEntry}
        />
      </QueryClientProvider>,
    );

    await screen.findByText('工业控制用低功耗运放有哪些选择？');
    fireEvent.click(screen.getByRole('button', { name: '历史补录 / 单条直录' }));

    fireEvent.change(await screen.findByLabelText('选择问题'), { target: { value: promptId } });
    fireEvent.change(screen.getByLabelText('选择平台入口'), { target: { value: profileId } });
    expect(screen.getByText(/该平台入口要求上传现场截图/)).toBeTruthy();
    fireEvent.change(screen.getByPlaceholderText('如：上周豆包聊天记录截图'), {
      target: { value: '上周企微聊天截图' },
    });

    // 第一次请求模拟响应超时
    fireEvent.click(screen.getByRole('button', { name: '创建并进入录入' }));
    expect(await screen.findByText('直录响应超时')).toBeTruthy();
    expect(onOpenRunEntry).not.toHaveBeenCalled();

    // 重试时必须携带同一个 Idempotency-Key，成功后导航至可恢复的 run_id 路由
    fireEvent.click(screen.getByRole('button', { name: '创建并进入录入' }));
    await waitFor(() => expect(onOpenRunEntry).toHaveBeenCalledWith(directRunId));

    await waitFor(() => expect(mockPost).toHaveBeenCalledTimes(2));
    const firstOpts = mockPost.mock.calls[0]![1] as {
      params: { header: Record<string, string> };
      body: Record<string, unknown>;
    };
    const secondOpts = mockPost.mock.calls[1]![1] as {
      params: { header: Record<string, string> };
      body: Record<string, unknown>;
    };
    expect(firstOpts.params.header['Idempotency-Key']).toBeTruthy();
    expect(firstOpts.params.header['Idempotency-Key']).toBe(
      secondOpts.params.header['Idempotency-Key'],
    );
    expect(secondOpts.body.inline_review).toBeUndefined();
    expect(secondOpts.body.answer_text).toBeUndefined();
  });
});
