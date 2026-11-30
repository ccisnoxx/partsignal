import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  BUSINESS_TIMEZONE,
  buildPresetBusinessDateRange,
  formatDateInTimeZone,
  formatDateTimeLocalInTimeZone,
  parseBusinessDateTimeLocalToIso,
} from '@/shared/lib/business-time';
import { LeadershipDashboardPage } from './leadership-dashboard-page';

const linkPropsSpy = vi.fn();

vi.mock('@tanstack/react-router', () => ({
  Link: ({ children, to, search }: { children: ReactNode; to: string; search?: unknown }) => {
    linkPropsSpy({ to, search });
    return <a href={to}>{children}</a>;
  },
}));

const mockGet = vi.fn();
const mockPost = vi.fn();

vi.mock('@/shared/api/client', () => ({
  api: {
    GET: (...args: unknown[]) => mockGet(...args),
    POST: (...args: unknown[]) => mockPost(...args),
  },
}));

const minimalDashboard = {
  as_of: '2026-11-29T00:30:00+08:00',
  period_from: '2026-11-22T16:00:00Z',
  period_to: '2026-11-29T16:00:00Z',
  timezone: 'Asia/Shanghai',
  bucket_granularity: 'DAY' as const,
  comparability_warnings: [],
  summary_cards: {
    perspective: 'COMPANY' as const,
    selected_product_label: null,
    natural_mention_rate: {
      numerator: 1,
      denominator: 2,
      rate: 0.5,
      ci_95: null,
      previous_numerator: 0,
      previous_denominator: 0,
      previous_rate: null,
      delta_pp: null,
      delta_ci_95: null,
    },
    brand_mention_breakdown: {
      numerator: 1,
      denominator: 2,
      rate: 0.5,
      ci_95: null,
      previous_numerator: 0,
      previous_denominator: 0,
      previous_rate: null,
      delta_pp: null,
      delta_ci_95: null,
    },
    product_mention_breakdown: {
      numerator: 0,
      denominator: 2,
      rate: 0,
      ci_95: null,
      previous_numerator: 0,
      previous_denominator: 0,
      previous_rate: null,
      delta_pp: null,
      delta_ci_95: null,
    },
    article_citation_hit_rate: {
      numerator: 0,
      denominator: 2,
      rate: 0,
      ci_95: null,
      previous_numerator: 0,
      previous_denominator: 0,
      previous_rate: null,
      delta_pp: null,
      delta_ci_95: null,
    },
    citation_unobserved_count: 0,
    core_question_coverage: {
      hit_questions: 1,
      sampled_questions: 1,
      total_core_questions: 1,
      unsampled_questions: 0,
      coverage_rate: 1,
    },
    first_cited_articles: {
      first_cited_count: 0,
      total_cited_publications_in_period: 0,
      note: '系统观测历史内首次观察到被引用，不代表全网历史首次',
    },
    recommendation_rate: {
      numerator: 0,
      denominator: 2,
      rate: 0,
      ci_95: null,
      previous_numerator: 0,
      previous_denominator: 0,
      previous_rate: null,
      delta_pp: null,
      delta_ci_95: null,
    },
    recommendation_unknown_count: 0,
  },
  trend_series: [],
  platform_comparisons: [],
  question_platform_matrix: [],
  article_performance: [],
  brand_model_section: {
    category: 'BRAND_MODEL' as const,
    total_runs: 0,
    valid_completed_runs: 0,
    mention_hit_runs: 0,
    citation_hit_runs: 0,
    needs_review_runs: 0,
    failed_runs: 0,
  },
  article_lookup_section: {
    category: 'ARTICLE_LOOKUP' as const,
    total_runs: 0,
    valid_completed_runs: 0,
    mention_hit_runs: 0,
    citation_hit_runs: 0,
    needs_review_runs: 0,
    failed_runs: 0,
  },
  data_quality: {
    planned_total: 2,
    completed_valid_count: 2,
    needs_review_count: 0,
    pending_count: 0,
    failed_count: 0,
    cancelled_count: 0,
    query_modified_excluded_count: 0,
    exploratory_excluded_count: 0,
    backfill_count: 0,
    citation_partial_or_unknown_count: 0,
    pending_candidate_links_count: 0,
  },
  evidence_run_ids: [],
};

beforeEach(() => {
  mockGet.mockReset();
  mockPost.mockReset();
  linkPropsSpy.mockReset();

  mockGet.mockImplementation(async (path: string) => {
    if (path === '/api/v1/geo/leadership-dashboard/filter-options') {
      return {
        data: { products: [], platforms: [], core_plans: [] },
        response: new Response(null, { status: 200 }),
      };
    }
    return { data: minimalDashboard, response: new Response(null, { status: 200 }) };
  });

  mockPost.mockResolvedValue({
    data: {
      id: 'snap-1',
      title: '测试冻结快照',
      revision_no: 1,
    },
    response: new Response(null, { status: 201 }),
  });
});

describe('business-time & LeadershipDashboard timezone alignment', () => {
  it('formats Shanghai midnight and parses Beijing datetime-local without 8-hour shift', () => {
    // 2026-11-28T16:30:00Z === 2026-11-29 00:30 北京时间
    const shanghaiAfterMidnight = new Date('2026-11-28T16:30:00Z');
    expect(formatDateInTimeZone(shanghaiAfterMidnight)).toBe('2026-11-29');
    expect(formatDateTimeLocalInTimeZone(shanghaiAfterMidnight)).toBe('2026-11-29T00:30');

    // 2026-11-29T12:00:00Z === 2026-11-29 20:00 北京时间
    const eveningUtc = new Date('2026-11-29T12:00:00Z');
    const localInput = formatDateTimeLocalInTimeZone(eveningUtc);
    expect(localInput).toBe('2026-11-29T20:00');
    const submittedIso = parseBusinessDateTimeLocalToIso(localInput);
    expect(submittedIso).toBe('2026-11-29T20:00:00+08:00');
    expect(new Date(submittedIso).toISOString()).toBe('2026-11-29T12:00:00.000Z');

    const preset = buildPresetBusinessDateRange(7, shanghaiAfterMidnight);
    expect(preset).toEqual({ fromDate: '2026-11-23', toDate: '2026-11-29' });
  });

  it('sends period_from_date/period_to_date and Asia/Shanghai consistently to live, print, and snapshot APIs', async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <LeadershipDashboardPage canOperate csrfToken="csrf-tz-test-token-1234567890123456" />
      </QueryClientProvider>,
    );

    const startInput = await screen.findByLabelText('开始日期');
    const endInput = screen.getByLabelText('结束日期');
    fireEvent.change(startInput, { target: { value: '2026-11-23' } });
    fireEvent.change(endInput, { target: { value: '2026-11-29' } });

    await waitFor(() => {
      const dashCalls = mockGet.mock.calls.filter(
        ([path]) => path === '/api/v1/geo/leadership-dashboard',
      );
      const lastQuery = (dashCalls.at(-1)?.[1] as { params?: { query?: Record<string, unknown> } })
        ?.params?.query;
      expect(lastQuery?.period_from_date).toBe('2026-11-23');
      expect(lastQuery?.period_to_date).toBe('2026-11-29');
      expect(lastQuery?.timezone).toBe(BUSINESS_TIMEZONE);
      expect(lastQuery?.period_from).toBeUndefined();
      expect(lastQuery?.period_to).toBeUndefined();
    });

    const printLinks = linkPropsSpy.mock.calls
      .map(([arg]) => arg as { to: string; search?: Record<string, unknown> })
      .filter((call) => call.to === '/geo/dashboard/print');
    const latestPrintSearch = printLinks.at(-1)?.search;
    expect(latestPrintSearch?.period_from_date).toBe('2026-11-23');
    expect(latestPrintSearch?.period_to_date).toBe('2026-11-29');
    expect(latestPrintSearch?.timezone).toBe(BUSINESS_TIMEZONE);

    fireEvent.click(screen.getByRole('button', { name: '冻结周报快照' }));
    fireEvent.click(await screen.findByRole('button', { name: '确认冻结' }));

    await waitFor(() => {
      expect(mockPost).toHaveBeenCalledWith(
        '/api/v1/geo/report-snapshots',
        expect.objectContaining({
          body: expect.objectContaining({
            period_from_date: '2026-11-23',
            period_to_date: '2026-11-29',
            timezone: BUSINESS_TIMEZONE,
          }),
        }),
      );
    });
  });
});
