/** 在唯一隔离真实栈中验证旧版 GEO Observation 冻结只读合同与历史视图。 */
import { randomUUID } from 'node:crypto';
import {
  expect,
  test,
  type APIResponse,
  type Page,
  type Response,
} from '@playwright/test';

import type { components } from '../../src/shared/api/generated/schema';
import { registerCurrentRealStackCookies, registerRealStackLoginSecrets } from './real-stack-session';

type AuthSession = components['schemas']['AuthSession'];
type ErrorEnvelope = components['schemas']['ErrorEnvelope'];
type GeoObservationListPage = components['schemas']['GeoObservationListPage'];
type Product = components['schemas']['Product'];

const realStackEnabled = process.env.PARTSIGNAL_E2E_REAL_STACK === '1';
const apiBaseUrl = process.env.PARTSIGNAL_E2E_API_BASE_URL ?? 'http://127.0.0.1:8000';
const password = process.env.PARTSIGNAL_SEED_ADMIN_PASSWORD ?? 'partsignal-admin-dev';
const browserErrors = new WeakMap<Page, string[]>();

test.skip(!realStackEnabled, '只由隔离真实栈入口运行');
test.setTimeout(90_000);

test.beforeEach(async ({ page }) => {
  const errors: string[] = [];
  browserErrors.set(page, errors);
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(`console.error: ${message.text()}`);
  });
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
  page.on('requestfailed', (request) => {
    if (request.failure()?.errorText === 'net::ERR_ABORTED') return;
    errors.push(`requestfailed: ${request.method()} ${new URL(request.url()).pathname}`);
  });
});

test.afterEach(async ({ context, page }) => {
  await registerCurrentRealStackCookies(context, apiBaseUrl);
  expect(browserErrors.get(page), 'GEO 真实栈不得产生未处理浏览器错误').toEqual([]);
});

async function responseBody<T>(response: APIResponse | Response): Promise<T> {
  if (!response.ok()) {
    throw new Error(
      `真实 E2E API 请求失败：${response.status()} ${response.url()} ${await response.text()}`,
    );
  }
  return response.json() as Promise<T>;
}

async function login(page: Page): Promise<AuthSession> {
  const session = await responseBody<AuthSession>(await page.request.post(
    `${apiBaseUrl}/api/v1/auth/login`,
    { data: { username: 'admin', password } },
  ));
  await registerRealStackLoginSecrets(page.context(), apiBaseUrl, session.csrf_token);
  return session;
}

test('Flow A：旧版人工观测写入入口按合同冻结返回 410 LEGACY_OBSERVATION_ENTRY_FROZEN', async ({ page }) => {
  const suffix = randomUUID().slice(0, 8);
  const session = await login(page);
  const headers = { 'X-CSRF-Token': session.csrf_token };

  const product = await responseBody<Product>(await page.request.post(
    `${apiBaseUrl}/api/v1/products`,
    {
      data: {
        part_number: `GEO-FROZEN-${suffix}`,
        brand: 'TI',
        category: '电源管理',
      },
      headers,
    },
  ));

  const body = {
    product_id: product.id,
    query_topic_id: randomUUID(),
    search_platform: 'Perplexity',
    search_query: `旧版冻结写入验证 ${suffix}`,
    tested_at: '2026-07-10T08:00:00Z',
    article_results: [{
      published_article_id: randomUUID(),
      discovered: true,
      mentioned: false,
      accuracy: 'PARTIAL',
    }],
    attachment_file_ids: [],
    notes: `冻结合同验证 ${suffix}`,
  };

  const frozenResponse = await page.request.post(`${apiBaseUrl}/api/v1/geo-observations`, {
    data: body,
    headers,
  });
  expect(frozenResponse.status()).toBe(410);
  const error = await frozenResponse.json() as ErrorEnvelope;
  expect(error.error.code).toBe('LEGACY_OBSERVATION_ENTRY_FROZEN');
  expect(error.error.message).toContain('今日监测');

  const correctionContextResponse = await page.request.get(
    `${apiBaseUrl}/api/v1/geo-observations/${randomUUID()}/correction-context`,
  );
  expect(correctionContextResponse.status()).toBe(404);

  const list = await responseBody<GeoObservationListPage>(await page.request.get(
    `${apiBaseUrl}/api/v1/geo-observations?product_id=${product.id}`,
  ));
  expect(list.items).toEqual([]);
});

test('Flow B：旧版 GEO 观测历史列表与文章关系洞察只读视图在真实栈正常加载', async ({ page }) => {
  await login(page);

  const observationsResponse = page.waitForResponse((response) => (
    response.request().method() === 'GET'
    && new URL(response.url()).pathname === '/api/v1/geo-observations/list-items'
  ));
  await page.goto('/geo/observations');
  expect((await observationsResponse).status()).toBe(200);
  await expect(page.getByRole('heading', { level: 1, name: '历史观测记录' })).toBeVisible();
  await expect(page.getByText('历史入口已停止新增与追加更正').first()).toBeVisible();

  const insightsResponse = page.waitForResponse((response) => (
    response.request().method() === 'GET'
    && new URL(response.url()).pathname === '/api/v1/geo-insights'
  ));
  await page.goto('/geo/insights');
  expect((await insightsResponse).status()).toBe(200);
  await expect(page.getByRole('heading', { level: 1, name: '文章关系洞察' })).toBeVisible();
});
