import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { DailyChecklistItem } from './daily-checklist.api';
import { DailyChecklistCapture } from './daily-checklist-capture';

const mockPost = vi.fn();

vi.mock('@/shared/api/client', () => ({
  api: {
    GET: vi.fn(),
    POST: (...args: unknown[]) => mockPost(...args),
  },
}));

const subjectBrandId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const pubId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

const optionalScreenshotItem: DailyChecklistItem = {
  run_id: '11111111-1111-4111-8111-111111111112',
  batch_id: '22222222-2222-4222-8222-222222222222',
  plan_id: null,
  plan_name: '核心基线-每日元宝',
  prompt_variant_id: '33333333-3333-4333-8333-333333333333',
  prompt_text: '低功耗精密运放推荐哪些品牌？',
  prompt_category: 'NATURAL_DEMAND',
  prompt_priority: 'CORE',
  collection_profile_id: '44444444-4444-4444-8444-444444444444',
  profile_name: '元宝网页端',
  platform_name: '元宝',
  web_search_policy: 'OPTIONAL',
  require_screenshot: false,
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
});

describe('DailyChecklistCapture explicit review, invalidation & Beijing time', () => {
  it('defaults confirmAll to false, invalidates preview when answer edits, and submits explicit decisions + Beijing time', async () => {
    mockPost.mockImplementation(async (path: string) => {
      if (path === '/api/v1/geo/observation-runs/{run_id}/manual-preview') {
        return {
          data: {
            run_id: optionalScreenshotItem.run_id,
            subjects: [
              {
                subject_id: subjectBrandId,
                subject_type: 'OWN_BRAND',
                display_name: 'PartSignal',
                product_id: null,
                mentioned: true,
                mention_count: 1,
                matched_aliases: ['PartSignal'],
                recommendation: 'NOT_RECOMMENDED',
                rank: null,
              },
            ],
            extracted_urls: [],
            citation_suggestions: [
              {
                original_url: 'https://zhuanlan.zhihu.com/p/1001?utm=test',
                normalized_url: 'https://zhuanlan.zhihu.com/p/1001?utm=test',
                hostname: 'zhuanlan.zhihu.com',
                source: 'INPUT',
                suggested_article_publication_id: pubId,
                suggested_article_title: '低功耗运放指南',
                suggested_publication_title: '知乎-低功耗运放指南',
                suggested_platform_name: '知乎',
                match_method: 'STRIPPED_TRACKING_CANDIDATE',
                suggested_link_status: 'CANDIDATE',
                match_reason: '去除追踪参数后命中',
              },
            ],
            review_required_reasons: [],
          },
          response: new Response(null, { status: 200 }),
        };
      }
      if (path === '/api/v1/geo/observation-runs/{run_id}/manual-submit') {
        return {
          data: {
            run_id: optionalScreenshotItem.run_id,
            answer_snapshot_id: '77777777-7777-4777-8777-777777777777',
            answer_sha256: 'c'.repeat(64),
            run_revision: 1,
            draft_revision: 0,
            collected_at: '2026-11-29T12:00:00Z',
            submitted_at: '2026-11-29T12:01:00Z',
            collection_status: 'COLLECTED',
            run_status: 'COMPLETED',
            analysis_dispatch: 'SYNC_COMPLETED',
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
          item={optionalScreenshotItem}
          onClose={vi.fn()}
          onCompleted={onCompleted}
        />
      </QueryClientProvider>,
    );

    const confirmCheckbox = screen.getByRole('checkbox') as HTMLInputElement;
    expect(confirmCheckbox.checked).toBe(false);
    expect(confirmCheckbox.disabled).toBe(true);

    // 填写正文与引用 URL
    fireEvent.change(screen.getByLabelText(/实际回答原文/), {
      target: { value: '推荐关注 PartSignal。' },
    });
    fireEvent.change(screen.getByLabelText(/引用 URL/), {
      target: { value: 'https://zhuanlan.zhihu.com/p/1001?utm=test' },
    });
    // 明确设置北京时间为 2026-11-29 20:00
    fireEvent.change(screen.getByLabelText('实际查询时间'), {
      target: { value: '2026-11-29T20:00' },
    });

    // 运行规则预判
    fireEvent.click(screen.getByRole('button', { name: '自动规则预判' }));
    expect(await screen.findByText('PartSignal')).toBeTruthy();
    expect(confirmCheckbox.disabled).toBe(false);

    // 勾选确认后修改回答正文 -> 预判立即失效，勾选被撤销并禁用
    fireEvent.click(confirmCheckbox);
    expect(confirmCheckbox.checked).toBe(true);

    fireEvent.change(screen.getByLabelText(/实际回答原文/), {
      target: { value: '第一推荐关注 PartSignal PS-OPA2333。' },
    });
    expect(confirmCheckbox.checked).toBe(false);
    expect(confirmCheckbox.disabled).toBe(true);
    expect(screen.getByText(/当前预判结果已失效/)).toBeTruthy();

    // 重新预判并人工逐项修正推荐、排名与候选引用归属
    fireEvent.click(screen.getByRole('button', { name: '自动规则预判' }));
    await waitFor(() => expect(confirmCheckbox.disabled).toBe(false));

    fireEvent.change(screen.getByLabelText('PartSignal 推荐判断'), {
      target: { value: 'RECOMMENDED' },
    });
    fireEvent.change(screen.getByLabelText('PartSignal 推荐排名'), {
      target: { value: '1' },
    });
    fireEvent.change(screen.getByLabelText('引用 https://zhuanlan.zhihu.com/p/1001?utm=test 归属判断'), {
      target: { value: 'CONFIRM' },
    });

    fireEvent.click(confirmCheckbox);
    fireEvent.click(screen.getByRole('button', { name: '确认分析并保存' }));

    await waitFor(() => expect(onCompleted).toHaveBeenCalledWith('COMPLETED'));

    const submitCall = mockPost.mock.calls.find(
      ([path]) => path === '/api/v1/geo/observation-runs/{run_id}/manual-submit',
    );
    expect(submitCall).toBeTruthy();
    const body = (submitCall?.[1] as { body: Record<string, unknown> }).body;
    expect(body.collected_at).toBe('2026-11-29T20:00:00+08:00');
    expect(body.inline_review).toEqual({
      confirm_all: true,
      subject_decisions: [
        {
          subject_id: subjectBrandId,
          mentioned: true,
          recommendation: 'RECOMMENDED',
          rank: 1,
        },
      ],
      citation_decisions: [
        {
          normalized_url: 'https://zhuanlan.zhihu.com/p/1001?utm=test',
          article_publication_id: pubId,
          action: 'CONFIRM',
        },
      ],
      comment: '',
    });
  });
});
