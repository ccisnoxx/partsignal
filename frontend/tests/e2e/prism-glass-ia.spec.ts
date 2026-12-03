/** 信息架构重构、中文化与 Prism Glass 视觉系统多尺寸端到端验收。 */
import { expect, test, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

import type { components } from '../../src/shared/api/generated/schema';

type AuthUser = components['schemas']['User'];

const VISUAL_OUT_DIR = process.env.PARTSIGNAL_VISUAL_OUT_DIR;

const adminUser: AuthUser = {
  id: '00000000-0000-4000-8000-000000000001',
  username: 'admin',
  display_name: '系统管理员',
  account_type: 'ADMIN',
  is_active: true,
  must_change_password: false,
  workflow_stage: 'ACTIVE',
  primary_task: 'MANAGE_USER',
  available_actions: [],
  deletion: null,
  revision: 1,
  created_at: '2026-08-08T00:00:00Z',
};

const viewerUser: AuthUser = {
  ...adminUser,
  id: '00000000-0000-4000-8000-000000000003',
  username: 'leader',
  display_name: '管理层只读',
  account_type: 'VIEWER',
};

const sampleWorkbench: components['schemas']['WorkbenchAggregate'] = {
  generated_at: '2026-12-01T08:00:00Z',
  actionable_counts: {
    fact_reviews: { value: 1, href: '/products?workbench=fact-review' },
    content_reviews: { value: 3, href: '/content/tasks?workbench=content-review' },
    publication_verifications: { value: 2, href: '/publishing/work?workbench=verification' },
    publication_actions: {
      value: 2,
      links: [{ label: '处理待开始发布', href: '/publishing/work?workbench=ready' }],
    },
    content_issues: { value: 1, href: '/publishing/issues?workbench=open' },
    geo_accuracy_issues: {
      value: 2,
      links: [{ label: '核查准确性异常', href: '/geo/observations?workbench=accuracy' }],
    },
  },
  workflow_health: {
    product_facts: { status: 'CLEAR', summary: '产品事实状态正常' },
    content: { status: 'ATTENTION', summary: '3 篇待审核内容任务' },
    publication: { status: 'ATTENTION', summary: '2 项待核验发布' },
    geo: { status: 'CLEAR', summary: '近期采样按计划执行' },
  },
  geo_summary: {
    window: { date_from: '2026-11-01', date_to: '2026-12-01' },
    discovery_rate: { numerator: 18, denominator: 24, value: 0.75 },
    mention_rate: { numerator: 15, denominator: 24, value: 0.625 },
    accuracy_rate: { numerator: 14, denominator: 15, value: 0.933 },
  },
  recent_attention_items: [
    {
      category: 'CONTENT_REVIEW',
      resource_id: '10000000-0000-4000-8000-000000000001',
      title: 'OPA2333 精密运放国产替代选型指南',
      summary: '等待事实与技术口径复核',
      occurred_at: '2026-12-01T07:30:00Z',
      href: '/content/tasks/10000000-0000-4000-8000-000000000001',
    },
  ],
};

const sampleInbox: components['schemas']['WorkbenchInbox'] = {
  generated_at: '2026-12-01T08:00:00Z',
  timezone: 'Asia/Shanghai',
  active_bucket: 'assigned_to_me',
  bucket_counts: {
    assigned_to_me: 2,
    due_today: 1,
    overdue: 0,
    pending_review: 3,
    awaiting_publication: 2,
    awaiting_verification: 2,
    needs_fix: 1,
    high_priority_geo_opportunities: 4,
  },
  items: [
    {
      item_kind: 'CONTENT_REVIEW',
      resource_id: '10000000-0000-4000-8000-000000000001',
      title: 'OPA2333 精密运放国产替代选型指南',
      summary: '知乎 · 等待审核',
      priority: 'HIGH',
      assignee: {
        id: adminUser.id,
        username: adminUser.username,
        display_name: adminUser.display_name,
      },
      due_at: '2026-12-01T18:00:00Z',
      is_overdue: false,
      blocked_reason: null,
      buckets: ['assigned_to_me', 'due_today', 'pending_review'],
      href: '/content/tasks/10000000-0000-4000-8000-000000000001',
      updated_at: '2026-12-01T07:45:00Z',
    },
  ],
};

const sampleDashboard = {
  as_of: '2026-12-01T10:00:00Z',
  period_from: '2026-11-25T00:00:00Z',
  period_to: '2026-12-01T23:59:59Z',
  bucket_granularity: 'DAY',
  comparability_warnings: [],
  summary_cards: {
    perspective: 'COMPANY',
    selected_product_label: null,
    natural_mention_rate: {
      numerator: 18,
      denominator: 24,
      rate: 0.75,
      ci_95: { lower: 0.55, upper: 0.88, sample_size: 24, method: 'WILSON_95' },
      previous_numerator: 14,
      previous_denominator: 24,
      previous_rate: 0.583,
      delta_pp: 16.7,
      delta_ci_95: null,
    },
    brand_mention_breakdown: {
      numerator: 18,
      denominator: 24,
      rate: 0.75,
      ci_95: null,
      previous_numerator: 0,
      previous_denominator: 0,
      previous_rate: null,
      delta_pp: null,
      delta_ci_95: null,
    },
    product_mention_breakdown: {
      numerator: 14,
      denominator: 24,
      rate: 0.583,
      ci_95: null,
      previous_numerator: 0,
      previous_denominator: 0,
      previous_rate: null,
      delta_pp: null,
      delta_ci_95: null,
    },
    article_citation_hit_rate: {
      numerator: 11,
      denominator: 22,
      rate: 0.5,
      ci_95: null,
      previous_numerator: 8,
      previous_denominator: 22,
      previous_rate: 0.364,
      delta_pp: 13.6,
      delta_ci_95: null,
    },
    citation_unobserved_count: 2,
    core_question_coverage: {
      hit_questions: 9,
      sampled_questions: 10,
      total_core_questions: 12,
      unsampled_questions: 2,
      coverage_rate: 0.75,
    },
    first_cited_articles: {
      first_cited_count: 4,
      total_cited_publications_in_period: 7,
      note: '系统观测历史内首次观察到被引用',
    },
    recommendation_rate: {
      numerator: 10,
      denominator: 18,
      rate: 0.556,
      ci_95: null,
      previous_numerator: 0,
      previous_denominator: 0,
      previous_rate: null,
      delta_pp: null,
      delta_ci_95: null,
    },
    recommendation_unknown_count: 2,
  },
  trend_series: [
    {
      bucket_key: '2026-11-28',
      label: '11-28',
      mention_numerator: 5,
      mention_denominator: 8,
      natural_mention_rate: 0.625,
      citation_numerator: 3,
      citation_denominator: 8,
      citation_hit_rate: 0.375,
    },
    {
      bucket_key: '2026-11-29',
      label: '11-29',
      mention_numerator: 6,
      mention_denominator: 8,
      natural_mention_rate: 0.75,
      citation_numerator: 4,
      citation_denominator: 7,
      citation_hit_rate: 0.571,
    },
    {
      bucket_key: '2026-11-30',
      label: '11-30',
      mention_numerator: 7,
      mention_denominator: 8,
      natural_mention_rate: 0.875,
      citation_numerator: 4,
      citation_denominator: 7,
      citation_hit_rate: 0.571,
    },
  ],
  platform_comparisons: [
    {
      surface_id: '00000000-0000-4000-8000-000000000011',
      platform_name: 'DeepSeek',
      collection_mode: 'API',
      mention_numerator: 10,
      mention_denominator: 12,
      natural_mention_rate: 0.833,
      mention_ci_95: null,
      citation_numerator: 6,
      citation_denominator: 11,
      citation_hit_rate: 0.545,
      needs_review_count: 0,
      failed_count: 0,
    },
    {
      surface_id: '00000000-0000-4000-8000-000000000012',
      platform_name: '豆包',
      collection_mode: 'MANUAL',
      mention_numerator: 8,
      mention_denominator: 12,
      natural_mention_rate: 0.667,
      mention_ci_95: null,
      citation_numerator: 5,
      citation_denominator: 11,
      citation_hit_rate: 0.455,
      needs_review_count: 1,
      failed_count: 0,
    },
  ],
  question_platform_matrix: [
    {
      prompt_variant_id: '00000000-0000-4000-8000-000000000021',
      prompt_text: '工业控制用低功耗精密运放有哪些推荐？',
      prompt_priority: 'CORE',
      cells: [
        {
          surface_id: '00000000-0000-4000-8000-000000000011',
          platform_name: 'DeepSeek',
          cell_status: 'HIT',
          valid_count: 6,
          mention_hit_count: 5,
          citation_hit_count: 3,
          needs_review_count: 0,
          failed_count: 0,
          run_ids: ['00000000-0000-4000-8000-000000000099'],
        },
      ],
    },
  ],
  article_performance: [],
  brand_model_section: {
    category: 'BRAND_MODEL',
    total_runs: 6,
    valid_completed_runs: 6,
    mention_hit_runs: 5,
    citation_hit_runs: 3,
    needs_review_runs: 0,
    failed_runs: 0,
  },
  article_lookup_section: {
    category: 'ARTICLE_LOOKUP',
    total_runs: 4,
    valid_completed_runs: 4,
    mention_hit_runs: 4,
    citation_hit_runs: 3,
    needs_review_runs: 0,
    failed_runs: 0,
  },
  data_quality: {
    planned_total: 26,
    completed_valid_count: 24,
    needs_review_count: 1,
    pending_count: 1,
    failed_count: 0,
    cancelled_count: 0,
    query_modified_excluded_count: 0,
    exploratory_excluded_count: 0,
    backfill_count: 0,
    citation_partial_or_unknown_count: 2,
    pending_candidate_links_count: 1,
  },
  evidence_run_ids: ['00000000-0000-4000-8000-000000000099'],
};

const sampleOverview = {
  as_of: '2026-12-01T10:00:00Z',
  filters: { date_from: '2026-11-01T00:00:00Z', date_to: '2026-12-01T00:00:00Z' },
  cards: [
    {
      metric_code: 'eligible_runs',
      formula_version: 'server-metric-v1',
      value: 0.85,
      numerator: 17,
      denominator: 20,
      sample_level: 'STABLE',
      eligible_run_count: 20,
      excluded_run_count: 1,
      exclusion_reason_counts: [],
      unjudgeable_claim_count: 0,
      unavailable_reason: null,
      confidence_interval: null,
      cross_run_dispersion: null,
      drilldown: {
        operation_id: 'listGeoOverviewRuns',
        filters: { date_from: '2026-11-01T00:00:00Z', date_to: '2026-12-01T00:00:00Z' },
        metric_code: 'eligible_runs',
        cell_key: null,
        batch_id: null,
        cohort: 'DENOMINATOR',
      },
    },
  ],
  metric_cells: [],
  key_products: [],
  risks: [],
  recent_batches: [
    {
      batch_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      created_at: '2026-11-30T09:00:00Z',
      candidate_run_count: 12,
      status_counts: { COMPLETED: 10, FAILED: 2 },
      drilldown: {
        operation_id: 'listGeoOverviewRuns',
        filters: { date_from: '2026-11-01T00:00:00Z', date_to: '2026-12-01T00:00:00Z' },
        metric_code: 'eligible_runs',
        cell_key: null,
        batch_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        cohort: 'DENOMINATOR',
      },
    },
  ],
  data_quality: {
    candidate_run_count: 21,
    eligible_run_count: 20,
    excluded_run_count: 1,
    exclusion_reason_counts: [],
    status_counts: { COMPLETED: 20 },
    dimension_count: 2,
    cards: [],
  },
  open_opportunities: {
    as_of: '2026-12-01T10:00:00Z',
    open_count: 3,
    drilldown: {
      source_scope: { date_from: '2026-11-01T00:00:00Z', date_to: '2026-12-01T00:00:00Z' },
      open_only: true,
      status: null,
      priority: null,
    },
    by_status: [],
    by_priority: [],
  },
  unavailable_sections: [],
};

async function installMockApi(page: Page, user: AuthUser | null) {
  await page.route('**/api/v1/**', async (route) => {
    const req = route.request();
    const { pathname } = new URL(req.url());
    if (pathname === '/api/v1/auth/session') {
      await route.fulfill(
        user
          ? {
              status: 200,
              json: { user, csrf_token: 'prism-csrf', session_binding: 'b'.repeat(64) },
            }
          : { status: 204, body: '' },
      );
      return;
    }
    if (pathname === '/api/v1/workbench') {
      await route.fulfill({ status: 200, json: sampleWorkbench });
      return;
    }
    if (pathname === '/api/v1/workbench/inbox') {
      await route.fulfill({ status: 200, json: sampleInbox });
      return;
    }
    if (pathname === '/api/v1/geo/leadership-dashboard/filter-options') {
      await route.fulfill({
        status: 200,
        json: {
          products: [{ id: 'p-1', label: 'OPA2333 精密运放', meta: 'PartSignal' }],
          platforms: [{ id: '00000000-0000-4000-8000-000000000011', label: 'DeepSeek', meta: 'API' }],
          core_plans: [],
        },
      });
      return;
    }
    if (pathname === '/api/v1/geo/leadership-dashboard') {
      await route.fulfill({ status: 200, json: sampleDashboard });
      return;
    }
    if (pathname === '/api/v1/geo/overview') {
      await route.fulfill({ status: 200, json: sampleOverview });
      return;
    }
    if (pathname === '/api/v1/content/tasks' || pathname === '/api/v1/content-tasks') {
      const sampleTask = {
        id: '10000000-0000-4000-8000-000000000001',
        identifier: 'CT-20261201',
        product_id: '10000000-0000-4000-8000-000000000002',
        fact_version_id: '10000000-0000-4000-8000-000000000003',
        platform_profile_id: '10000000-0000-4000-8000-000000000004',
        campaign_id: null,
        query_topic_id: null,
        source_published_content_issue_id: null,
        current_content_version_id: '20000000-0000-4000-8000-000000000001',
        product: { id: '10000000-0000-4000-8000-000000000002', brand: 'PartSignal', part_number: 'OPA2333' },
        platform: { id: '10000000-0000-4000-8000-000000000004', name: '知乎专栏', website_url: null, logo: null },
        campaign: null,
        brief_summary: null,
        status: 'OPEN',
        workflow_stage: 'REVIEW_PENDING',
        primary_task: 'REVIEW_CONTENT',
        available_actions: [],
        deletion: null,
        current_content: {
          id: '20000000-0000-4000-8000-000000000001',
          version: 2,
          source_type: 'AI',
        },
        latest_generation_status: null,
        archived_at: null,
        revision: 3,
        created_by: adminUser.id,
        created_at: '2026-12-01T06:00:00Z',
        updated_at: '2026-12-01T07:30:00Z',
      } satisfies components['schemas']['ContentTaskListItem'];
      await route.fulfill({
        status: 200,
        json: {
          items: [sampleTask],
          page: 1,
          page_size: 20,
          total: 1,
        },
      });
      return;
    }
    if (pathname === '/api/v1/platforms' || pathname === '/api/v1/platform-profiles') {
      await route.fulfill({ status: 200, json: { items: [], page: 1, page_size: 20, total: 0 } });
      return;
    }
    if (pathname === '/api/v1/publication-workbench-summary') {
      await route.fulfill({
        status: 200,
        json: { ready_count: 2, active_count: 3, awaiting_verification_count: 1, action_required_count: 1 },
      });
      return;
    }
    if (pathname === '/api/v1/publication-ready-items') {
      await route.fulfill({ status: 200, json: { items: [] } });
      return;
    }
    if (pathname === '/api/v1/publication-works') {
      await route.fulfill({ status: 200, json: { items: [], page: 1, page_size: 20, total: 0 } });
      return;
    }
    if (pathname === '/api/v1/ai-channels') {
      await route.fulfill({
        status: 200,
        json: {
          items: [
            {
              id: '00000000-0000-4000-8000-000000000101',
              name: '生产 OpenAI 主渠道',
              description: '内容生成与摘要专用',
              protocol_type: 'openai-compatible-chat-completions',
              provider_brand: 'OPENAI',
              is_enabled: true,
              api_key_configured: true,
              header_count: 1,
              model_count: 3,
              enabled_model_count: 2,
              latest_test_status: 'PASSED',
              last_tested_at: '2026-12-01T06:00:00Z',
              configuration_status: 'READY',
              workflow_stage: 'ACTIVE',
              primary_task: 'VIEW_RUNTIME',
              available_actions: ['UPDATE', 'DISABLE'],
              revision: 2,
            },
          ],
          page: 1,
          page_size: 20,
          total: 1,
        },
      });
      return;
    }
    if (pathname === '/api/v1/content-tasks/10000000-0000-4000-8000-000000000001/editor-context') {
      const editorContext = {
        task: {
          id: '10000000-0000-4000-8000-000000000001',
          identifier: 'CT-20261201',
          status: 'OPEN',
          workflow_stage: 'DRAFT',
          primary_task: 'EDIT_AND_SUBMIT_REVIEW',
          available_actions: ['CANCEL'],
          deletion: null,
          revision: 3,
          created_by: adminUser.id,
          created_at: '2026-12-01T06:00:00Z',
          archived_at: null,
        },
        product: {
          id: '10000000-0000-4000-8000-000000000002',
          brand: 'PartSignal',
          part_number: 'OPA2333',
          category: '放大器',
          status: 'ACTIVE',
        },
        platform: { id: null, name: '知乎专栏', website_url: null, logo: null },
        campaign: null,
        brief: null,
        locked_fact_version: {
          id: '10000000-0000-4000-8000-000000000003',
          version: 2,
          status: 'APPROVED',
          classification: 'PUBLIC',
          body_markdown: '## 锁定产品事实\n\n失调电压典型值 2 µV，适合精密传感采集前端。',
        },
        current_content: {
          id: '20000000-0000-4000-8000-000000000001',
          task_id: '10000000-0000-4000-8000-000000000001',
          fact_version_id: '10000000-0000-4000-8000-000000000003',
          source_job_id: null,
          based_on_id: null,
          version: 2,
          source_type: 'HUMAN',
          title: 'OPA2333 精密零漂移运放选型指南',
          summary: '面向工业传感与称重前端的低失调选型说明',
          body_markdown: '# OPA2333 选型指南\n\n适用于微弱信号放大与高精度采集场景。',
          tags: ['运放', '精密采集'],
          content_hash: 'a'.repeat(64),
          status: 'DRAFT',
          workflow_stage: 'CURRENT_DRAFT',
          primary_task: 'EDIT_AND_SUBMIT_REVIEW',
          available_actions: ['SUBMIT_REVIEW', 'SAVE', 'DELETE'],
          revision: 2,
          quality_issues: [],
          created_by: adminUser.id,
          created_at: '2026-12-01T07:00:00Z',
        },
        comparison_content: null,
        diff: null,
        latest_generation: null,
        current_lineage: null,
        source: null,
      } satisfies components['schemas']['ContentEditorContext'];
      await route.fulfill({ status: 200, json: editorContext });
      return;
    }
    if (pathname === '/api/v1/geo/observation-batches') {
      await route.fulfill({
        status: 200,
        json: { items: [], total: 0, page: 1, page_size: 20, as_of: '2026-12-01T08:00:00Z' },
      });
      return;
    }
    if (pathname === '/api/v1/geo/observation-runs') {
      await route.fulfill({
        status: 200,
        json: { items: [], total: 0, page: 1, page_size: 20, as_of: '2026-12-01T08:00:00Z' },
      });
      return;
    }
    if (pathname === '/api/v1/geo/daily-checklist') {
      await route.fulfill({
        status: 200,
        json: {
          target_date: '2026-12-01',
          timezone: 'Asia/Shanghai',
          summary: {
            planned_total: 0,
            completed_count: 0,
            pending_count: 0,
            needs_review_count: 0,
            failed_count: 0,
            cancelled_count: 0,
          },
          items: [],
          core_plans: [],
          profiles: [],
          prompts: [],
          users: [],
          publications: [],
        },
      });
      return;
    }
    if (pathname === '/api/v1/geo-observations/list-items') {
      await route.fulfill({ status: 200, json: { items: [], total: 0, page: 1, page_size: 20 } });
      return;
    }
    await route.fulfill({ status: 200, json: { items: [], total: 0, page: 1, page_size: 20 } });
  });
}

const ASSERT_SCREENSHOTS = process.env.PARTSIGNAL_ASSERT_SCREENSHOTS === '1';

async function captureIfEnabled(page: Page, name: string) {
  if (ASSERT_SCREENSHOTS) {
    await expect(page).toHaveScreenshot(`${name}.png`, {
      fullPage: true,
      animations: 'disabled',
      maxDiffPixelRatio: 0.02,
    });
  }
  if (!VISUAL_OUT_DIR) return;
  mkdirSync(VISUAL_OUT_DIR, { recursive: true });
  await page.screenshot({ path: join(VISUAL_OUT_DIR, `${name}.png`), fullPage: false });
}

/**
 * 计算页面实际渲染的前景/合成背景 WCAG 2.1 对比度（支持半透明玻璃与多层祖先叠色）。
 */
async function expectContrastAtLeast(
  locator: ReturnType<Page['locator']>,
  minRatio: number,
  label: string,
) {
  const ratio = await locator.evaluate((el) => {
    const parseColor = (raw: string): [number, number, number, number] | null => {
      const match = raw.match(/rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)/i);
      if (!match) return null;
      return [
        Number(match[1]),
        Number(match[2]),
        Number(match[3]),
        match[4] === undefined ? 1 : Number(match[4]),
      ];
    };
    const composite = (
      fg: [number, number, number, number],
      bg: [number, number, number, number],
    ): [number, number, number, number] => {
      const a = fg[3] + bg[3] * (1 - fg[3]);
      if (a === 0) return [255, 255, 255, 1];
      return [
        (fg[0] * fg[3] + bg[0] * bg[3] * (1 - fg[3])) / a,
        (fg[1] * fg[3] + bg[1] * bg[3] * (1 - fg[3])) / a,
        (fg[2] * fg[3] + bg[2] * bg[3] * (1 - fg[3])) / a,
        a,
      ];
    };
    const luminance = (rgb: [number, number, number]) => {
      const channels = rgb.map((c) => {
        const s = c / 255;
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * channels[0]! + 0.7152 * channels[1]! + 0.0722 * channels[2]!;
    };

    const chain: [number, number, number, number][] = [];
    let current: Element | null = el;
    while (current) {
      const parsed = parseColor(window.getComputedStyle(current).backgroundColor);
      if (parsed && parsed[3] > 0) chain.push(parsed);
      current = current.parentElement;
    }
    const isDark = document.documentElement.dataset.theme === 'dark';
    let effectiveBg: [number, number, number, number] = isDark ? [11, 15, 23, 1] : [245, 247, 251, 1];
    for (let i = chain.length - 1; i >= 0; i -= 1) {
      effectiveBg = composite(chain[i]!, effectiveBg);
    }

    const fgRaw = parseColor(window.getComputedStyle(el).color) ?? (isDark ? [248, 250, 252, 1] : [15, 23, 42, 1]);
    const effectiveFg = composite(fgRaw, effectiveBg);
    const l1 = luminance([effectiveFg[0], effectiveFg[1], effectiveFg[2]]);
    const l2 = luminance([effectiveBg[0], effectiveBg[1], effectiveBg[2]]);
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  });

  expect(ratio, `${label} WCAG 2.1 对比度应 >= ${minRatio}，实际为 ${ratio.toFixed(2)}`).toBeGreaterThanOrEqual(
    minRatio,
  );
}

async function expectNoHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.innerWidth + 1);
}

test.describe('Prism Glass 信息架构、中文化与多尺寸验收', () => {
  test('登录页、5 层导航、active nav 隔离、二级标签、深色主题与减少透明效果', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });

    // 1. 登录页
    await installMockApi(page, null);
    await page.goto('/login');
    await expect(page.getByRole('heading', { level: 1, name: '登录' })).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await captureIfEnabled(page, '01-login-1440');

    // 2. 工作台（ADMIN）
    await page.unroute('**/api/v1/**');
    await installMockApi(page, adminUser);
    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1, name: '今日工作' })).toBeVisible();
    const focusBar = page.getByRole('region', { name: '今日处理重点' });
    await expect(focusBar).toBeVisible();
    await expect(focusBar.locator('.text-success')).toHaveCount(0);
    const nav = page.getByRole('navigation', { name: '主导航' });
    await expect(nav.getByRole('link', { name: '今日工作' })).toHaveAttribute('aria-current', 'page');
    await expect(nav.getByRole('link', { name: '分析中心' })).toBeVisible();
    await expect(nav.getByRole('button', { name: '系统设置' })).toBeVisible();
    await expect(nav).not.toContainText('旧版');
    await expectNoHorizontalOverflow(page);
    await captureIfEnabled(page, '02-workbench-1440');

    // 3. 效果总览
    await page.goto('/geo/dashboard');
    await expect(page.getByRole('heading', { level: 1, name: 'GEO 效果总览' })).toBeVisible();
    await expect(nav.getByRole('link', { name: '效果总览' })).toHaveAttribute('aria-current', 'page');
    await expect(nav.getByRole('link', { name: '分析中心' })).not.toHaveAttribute('aria-current', 'page');
    await expectNoHorizontalOverflow(page);
    await captureIfEnabled(page, '03-geo-dashboard-1440');

    // 4. 分析中心（独立高亮，不得高亮效果总览）
    await page.goto('/geo/overview');
    await expect(page.getByRole('heading', { level: 1, name: '分析中心' })).toBeVisible();
    await expect(nav.getByRole('link', { name: '分析中心' })).toHaveAttribute('aria-current', 'page');
    await expect(nav.getByRole('link', { name: '效果总览' })).not.toHaveAttribute('aria-current', 'page');
    await expect(page.getByRole('navigation', { name: '分析中心视图' })).toBeVisible();
    await expect(page.getByText('已完成：10')).toBeVisible();
    await expect(page.getByText('失败：2')).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await captureIfEnabled(page, '04-analysis-center-1440');

    // 5. 内容任务列表
    await page.goto('/content/tasks');
    await expect(page.getByRole('heading', { level: 1, name: '内容任务' })).toBeVisible();
    await expect(page.getByRole('group', { name: '表格密度' })).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await captureIfEnabled(page, '05-content-tasks-1440');

    // 6. 发布管理（二级标签）
    await page.goto('/publishing/work');
    await expect(page.getByRole('heading', { level: 1, name: '发布任务' })).toBeVisible();
    await expect(nav.getByRole('link', { name: '发布管理' })).toHaveAttribute('aria-current', 'page');
    const pubSubNav = page.getByRole('navigation', { name: '发布管理视图' });
    await expect(pubSubNav.getByRole('link', { name: '发布任务' })).toHaveAttribute('aria-current', 'page');
    await expect(pubSubNav.getByRole('link', { name: '发布成果' })).toBeVisible();
    await expect(pubSubNav.getByRole('link', { name: '发布后问题' })).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await captureIfEnabled(page, '06-publishing-1440');

    // 7. AI 服务渠道（中文状态与表头 + 浅色 WCAG 对比度自动核验）
    await page.goto('/settings/ai');
    await expect(page.getByRole('heading', { level: 1, name: 'AI 服务渠道' })).toBeVisible();
    await expect(nav.getByRole('link', { name: 'AI 服务渠道' })).toHaveAttribute('aria-current', 'page');
    await expect(page.getByRole('columnheader', { name: '服务商 / 协议' })).toBeVisible();
    await expect(page.getByText('已启用', { exact: true })).toBeVisible();
    await expect(page.getByText('连接通过', { exact: true })).toBeVisible();
    await expect(page.getByText('已就绪', { exact: true })).toBeVisible();
    await expectContrastAtLeast(page.getByRole('heading', { level: 1, name: 'AI 服务渠道' }), 4.5, '浅色页标题');
    await expectContrastAtLeast(nav.getByRole('link', { name: 'AI 服务渠道' }), 4.5, '浅色激活导航');
    await expectContrastAtLeast(page.getByRole('columnheader', { name: '服务商 / 协议' }), 4.5, '浅色表头');
    await expectNoHorizontalOverflow(page);
    await captureIfEnabled(page, '07-ai-channels-1440');

    // 8. 深色主题 + WCAG 对比度自动核验
    await page.goto('/geo/dashboard');
    await expect(page.getByRole('heading', { level: 1, name: 'GEO 效果总览' })).toBeVisible();
    await page.getByRole('button', { name: /切换界面外观/ }).click();
    await page.getByRole('menuitemradio', { name: '深色' }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForTimeout(220);
    await expectContrastAtLeast(page.getByRole('heading', { level: 1, name: 'GEO 效果总览' }), 4.5, '深色页标题');
    await expectContrastAtLeast(nav.getByRole('link', { name: '效果总览' }), 4.5, '深色激活导航');
    await captureIfEnabled(page, '08-dark-theme-1440');

    // 9. 减少透明效果模式（玻璃材质退化为不透明 + WCAG 对比度）
    await page.getByRole('button', { name: /切换界面外观/ }).click();
    await page.getByRole('menuitemcheckbox', { name: '减少透明效果' }).click();
    await expect(page.locator('html')).toHaveAttribute('data-reduce-transparency', 'true');
    await page.waitForTimeout(220);
    await expectContrastAtLeast(page.getByRole('heading', { level: 1, name: 'GEO 效果总览' }), 4.5, '减少透明页标题');
    const sidebarBlur = await page
      .locator('aside.glass-shell')
      .evaluate((el) => window.getComputedStyle(el).backdropFilter);
    expect(sidebarBlur === 'none' || sidebarBlur === '').toBe(true);
    const menuBg = await page
      .locator('[data-slot="dropdown-menu-content"]')
      .evaluate((el) => ({
        bg: window.getComputedStyle(el).backgroundColor,
        blur: window.getComputedStyle(el).backdropFilter,
      }));
    expect(menuBg.bg.startsWith('rgb(')).toBe(true);
    expect(menuBg.blur === 'none' || menuBg.blur === '').toBe(true);
    await captureIfEnabled(page, '09-reduce-transparency-1440');
  });

  test('VIEWER 首页与 4 种标准视口尺寸无横向溢出', async ({ page }) => {
    await installMockApi(page, viewerUser);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/');
    await expect(page).toHaveURL(/\/geo\/dashboard/);
    const nav = page.getByRole('navigation', { name: '主导航' });
    await expect(nav.getByRole('link')).toHaveCount(4);
    await expect(nav.getByRole('link', { name: '效果总览' })).toBeVisible();
    await expect(nav.getByRole('link', { name: '分析中心' })).toBeVisible();
    await expect(nav.getByRole('link', { name: '文章库' })).toBeVisible();
    await expect(nav.getByRole('link', { name: '产品资料' })).toBeVisible();
    await expect(page.getByRole('button', { name: '冻结周报快照' })).toHaveCount(0);

    const viewports = [
      { name: '390x844', width: 390, height: 844 },
      { name: '768x1024', width: 768, height: 1024 },
      { name: '1280x800', width: 1280, height: 800 },
      { name: '1440x900', width: 1440, height: 900 },
    ] as const;

    for (const vp of viewports) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await expect(page.getByRole('heading', { level: 1, name: 'GEO 效果总览' })).toBeVisible();
      await expectNoHorizontalOverflow(page);
      await captureIfEnabled(page, `10-viewer-dashboard-${vp.name}`);
    }
  });

  test('采集运行三标签与分段筛选、历史观测重定向及多页面响应式/深色弹窗验证', async ({ page }) => {
    await installMockApi(page, adminUser);
    await page.setViewportSize({ width: 1440, height: 900 });

    // 1. 采集运行：三项顶层二级导航，无重复视图切换，运行记录内提供 aria-pressed 状态筛选
    await page.goto('/geo/runs');
    await expect(page.getByRole('heading', { level: 1, name: '采集运行' })).toBeVisible();
    const runsSubNav = page.getByRole('navigation', { name: '采集运行视图' });
    await expect(runsSubNav.getByRole('link', { name: '批次', exact: true })).toHaveAttribute('aria-current', 'page');
    await expect(runsSubNav.getByRole('link', { name: '运行记录', exact: true })).toBeVisible();
    await expect(runsSubNav.getByRole('link', { name: '历史观测', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: '批次视图' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: '运行视图' })).toHaveCount(0);

    await runsSubNav.getByRole('link', { name: '运行记录', exact: true }).click();
    await expect(page).toHaveURL(/\/geo\/runs\?.*view=runs/);
    const statusFilter = page.getByRole('group', { name: '运行状态筛选' });
    await expect(statusFilter.getByRole('button', { name: '全部' })).toHaveAttribute('aria-pressed', 'true');
    await statusFilter.getByRole('button', { name: '失败记录' }).click();
    await expect(page).toHaveURL(/status=FAILED/);
    await expect(statusFilter.getByRole('button', { name: '失败记录' })).toHaveAttribute('aria-pressed', 'true');

    // 2. 点击历史观测：客户端无刷新导航，不渲染死入口“新建 Observation”
    await runsSubNav.getByRole('link', { name: '历史观测', exact: true }).click();
    await expect(page).toHaveURL(/\/geo\/observations/);
    await expect(page.getByRole('heading', { level: 1, name: '历史观测记录' })).toBeVisible();
    await expect(page.getByRole('link', { name: '新建 Observation' })).toHaveCount(0);

    // 3. 旧 /geo/observations/new 路由自动重定向至 /geo/today
    await page.goto('/geo/observations/new');
    await expect(page).toHaveURL(/\/geo\/today$/);

    // 4. 390px 移动端多关键页面 + 主导航抽屉
    await page.setViewportSize({ width: 390, height: 844 });
    for (const target of ['/content/tasks', '/geo/runs?view=runs', '/publishing/work']) {
      await page.goto(target);
      await expectNoHorizontalOverflow(page);
    }
    await page.getByRole('button', { name: '打开主导航' }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await expect(page.getByRole('dialog').getByRole('link', { name: '发布管理' })).toBeVisible();
    await page.keyboard.press('Escape');

    // 5. 768px 平板端 AI 服务渠道
    await page.setViewportSize({ width: 768, height: 1024 });
    await page.goto('/settings/ai');
    await expect(page.getByRole('heading', { level: 1, name: 'AI 服务渠道' })).toBeVisible();
    await expectNoHorizontalOverflow(page);

    // 6. 1280×800 内容编辑器工作区无横向溢出
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/content/tasks/10000000-0000-4000-8000-000000000001/editor');
    await expect(page.getByRole('textbox', { name: /标题/ }).first()).toBeVisible();
    await expectNoHorizontalOverflow(page);

    // 7. 1280×720 矮屏笔记本下侧栏双区滚动与激活项可见性验证
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto('/settings/ai');
    const laptopNav = page.getByRole('navigation', { name: '主导航' });
    const activeAiLink = laptopNav.getByRole('link', { name: 'AI 服务渠道' });
    await expect(activeAiLink).toHaveAttribute('aria-current', 'page');
    await expect(activeAiLink).toBeInViewport();
    await expectNoHorizontalOverflow(page);

    // 8. 1440px 深色模式下的数据表格与 Dialog 浮层及 WCAG 对比度核验
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.getByRole('button', { name: /切换界面外观/ }).click();
    await page.getByRole('menuitemradio', { name: '深色' }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expect(page.getByRole('columnheader', { name: '服务商 / 协议' })).toBeVisible();
    await expectContrastAtLeast(page.getByRole('columnheader', { name: '服务商 / 协议' }), 4.5, '深色表头');
    await expectContrastAtLeast(page.getByRole('link', { name: '生产 OpenAI 主渠道' }), 4.5, '深色表格链接');
    await page.getByRole('button', { name: '创建渠道' }).click();
    const createDialog = page.getByRole('dialog', { name: '创建 AI 渠道' });
    await expect(createDialog).toBeVisible();
    await expectContrastAtLeast(createDialog.getByRole('heading', { name: '创建 AI 渠道' }), 4.5, '深色弹窗标题');
    await expectNoHorizontalOverflow(page);
    await page.keyboard.press('Escape');
  });
});
