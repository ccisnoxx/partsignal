import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { DailyChecklistRunEntryPage } from './daily-checklist-run-entry-page';

const mockGet = vi.fn();
const mockPost = vi.fn();

vi.mock('@/shared/api/client', () => ({
  api: {
    GET: (...args: unknown[]) => mockGet(...args),
    POST: (...args: unknown[]) => mockPost(...args),
  },
}));

const runId = 'aaaaaaaa-1111-4111-8111-111111111111';

beforeEach(() => {
  mockGet.mockReset();
  mockPost.mockReset();
});

describe('DailyChecklistRunEntryPage (P2-3 recoverable URL entry)', () => {
  it('hydrates manual entry context directly by runId and submits with authoritative draft_revision', async () => {
    mockGet.mockImplementation(async (path: string) => {
      if (path === '/api/v1/geo/observation-runs/{run_id}/manual-entry') {
        return {
          data: {
            workflow_stage: 'WAITING_MANUAL_ENTRY',
            primary_task: 'MANUAL_ENTRY',
            available_actions: ['MANUAL_ENTRY', 'CANCEL'],
            run_id: runId,
            batch_id: 'bbbbbbbb-2222-4222-8222-222222222222',
            run_revision: 0,
            require_screenshot: false,
            draft_revision: 2,
            draft: {
              run_id: runId,
              draft_revision: 2,
              updated_by: '99999999-9999-4999-8999-999999999999',
              updated_at: '2026-11-29T11:55:00Z',
              draft: {
                answer_text: '先前保存的草稿回答内容。',
                answer_format: 'TEXT',
                web_search_observed: true,
                raw_payload_summary: {},
                raw_payload_file_id: null,
                screenshot_file_id: null,
                citations: [
                  {
                    original_url: 'https://example.com/draft-cite',
                    position: 1,
                    extraction_source: 'MANUAL',
                  },
                ],
                citation_observation: { status: 'COMPLETE', missing_reason: null },
                collected_at: '2026-11-29T11:50:00Z',
              },
            },
            collection_blockers: [],
            input_snapshot: {
              schema_version: 1,
              data_classification: 'PUBLIC',
              rule_set_revision: 1,
              prompt: {
                id: 'cccccccc-3333-4333-8333-333333333333',
                revision: 0,
                query_topic_id: 'dddddddd-4444-4444-8444-444444444444',
                query_topic_revision: 0,
                canonical_question: '工业控制低功耗运放选型',
                intent_type: 'PRODUCT',
                prompt_text: '历史补录：低功耗工业运放有哪些推荐品牌？',
                mention_mode: 'UNBRANDED',
                priority: 'CORE',
                language_code: 'zh-cn',
                region_code: 'CN',
              },
              profile: {
                id: 'eeeeeeee-5555-4555-8555-555555555555',
                revision: 0,
                name: '豆包历史补录配置',
                collection_mode: 'MANUAL',
                adapter_key: 'manual',
                adapter_version: 'manual-v1',
                language_code: 'zh-cn',
                region_code: 'CN',
                login_state: 'AUTHENTICATED',
                web_search_policy: 'REQUESTED',
                settings: { require_screenshot: false },
                surface: {
                  id: 'ffffffff-6666-4666-8666-666666666666',
                  revision: 0,
                  name: '豆包',
                  surface_kind: 'CONSUMER_UI',
                  provider_brand: 'CUSTOM',
                  compliance_status: 'APPROVED',
                  capabilities: {
                    answer_text: true,
                    citations: true,
                    web_search_signal: true,
                    model_version: false,
                    usage: false,
                    cost: false,
                  },
                },
              },
              subjects: [
                {
                  id: '11111111-7777-4777-8777-777777777777',
                  revision: 0,
                  subject_type: 'OWN_BRAND',
                  role: 'PRIMARY',
                  product_id: null,
                  parent_subject_id: null,
                  canonical_name: 'PartSignal',
                  display_name: 'PartSignal',
                  aliases: [],
                  domains: [],
                },
              ],
            },
          },
          response: new Response(null, { status: 200 }),
        };
      }
      return { data: null, response: new Response(null, { status: 404 }) };
    });

    mockPost.mockImplementation(async (path: string) => {
      if (path === '/api/v1/geo/observation-runs/{run_id}/manual-submit') {
        return {
          data: {
            run_id: runId,
            answer_snapshot_id: '22222222-8888-4888-8888-888888888888',
            answer_sha256: 'a'.repeat(64),
            run_revision: 1,
            draft_revision: 2,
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

    const onReturn = vi.fn();
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <DailyChecklistRunEntryPage
          csrfToken="csrf-token-123456789012345678901234"
          onReturnToChecklist={onReturn}
          runId={runId}
        />
      </QueryClientProvider>,
    );

    expect(await screen.findByText('历史补录：低功耗工业运放有哪些推荐品牌？')).toBeTruthy();
    expect(screen.getByText(/豆包 · 豆包历史补录配置/)).toBeTruthy();
    expect(screen.getByText(/已从服务端恢复先前保存的草稿（修订 v2）/)).toBeTruthy();
    expect((screen.getByLabelText(/实际回答原文/) as HTMLTextAreaElement).value).toBe(
      '先前保存的草稿回答内容。',
    );
    expect((screen.getByLabelText(/引用 URL/) as HTMLTextAreaElement).value).toContain(
      'https://example.com/draft-cite',
    );

    fireEvent.click(screen.getByRole('button', { name: '保存为待判断' }));

    await waitFor(() => expect(onReturn).toHaveBeenCalledWith('NEEDS_REVIEW'));
    const submitCall = mockPost.mock.calls.find(
      ([path]) => path === '/api/v1/geo/observation-runs/{run_id}/manual-submit',
    );
    expect(submitCall).toBeTruthy();
    const body = (submitCall![1] as { body: { expected_draft_revision: number; answer_text: string } }).body;
    expect(body.expected_draft_revision).toBe(2);
    expect(body.answer_text).toBe('先前保存的草稿回答内容。');
  });

  it('shows clear terminal notice when refreshing a run that was already submitted (409)', async () => {
    mockGet.mockResolvedValue({
      data: undefined,
      error: { error: { code: 'INVALID_STATE_TRANSITION', message: '当前运行不可编辑或再次正式提交' } },
      response: new Response(null, { status: 409 }),
    });

    const onReturn = vi.fn();
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <DailyChecklistRunEntryPage
          csrfToken="csrf-token-123456789012345678901234"
          onReturnToChecklist={onReturn}
          runId={runId}
        />
      </QueryClientProvider>,
    );

    expect(await screen.findByText(/当前运行不可编辑或再次正式提交/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: '重试加载' })).toBeNull();
    fireEvent.click(screen.getAllByRole('button', { name: '返回今日监测' })[0]!);
    expect(onReturn).toHaveBeenCalledTimes(1);
  });

  it('hides retry button on non-retryable 422 invalid runId error', async () => {
    mockGet.mockResolvedValue({
      data: undefined,
      error: { error: { code: 'VALIDATION_ERROR', message: '无效的运行编号' } },
      response: new Response(null, { status: 422 }),
    });
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <DailyChecklistRunEntryPage
          csrfToken="csrf-token-123456789012345678901234"
          onReturnToChecklist={vi.fn()}
          runId="not-a-uuid"
        />
      </QueryClientProvider>,
    );
    expect(await screen.findByText(/无效的运行编号/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: '重试加载' })).toBeNull();
  });
});
