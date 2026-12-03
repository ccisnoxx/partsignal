import { expect, test } from './fixtures/geo.fixture';

const canonicalList = '/geo/observations?page=1&pageSize=20';
const frozenNewRoute = '/geo/observations/new';
const legacyTopicId = '40000000-0000-4000-8000-000000000001';

test('历史观测列表不再暴露“新建 Observation”死入口，只提供前往今日监测', async ({ page }) => {
  await page.goto(canonicalList);
  await expect(page.getByRole('heading', { level: 1, name: '历史观测记录' })).toBeVisible();
  await expect(page.getByRole('link', { name: '新建 Observation' })).toHaveCount(0);
  await expect(page.getByRole('link', { name: '前往今日监测' }).first()).toHaveAttribute('href', '/geo/today');
});

test('直接访问旧版 /geo/observations/new 及携带历史参数链接均自动重定向至 /geo/today', async ({ page }) => {
  await page.route('**/api/v1/geo/daily-checklist*', async (route) => {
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
  });

  await page.goto(frozenNewRoute);
  await expect(page).toHaveURL(/\/geo\/today$/);

  await page.goto(`${frozenNewRoute}?queryTopicId=${legacyTopicId}&geoPlatform=DeepSeek`);
  await expect(page).toHaveURL(/\/geo\/today$/);
});
