import { detailIds, expect, test } from './fixtures/geo-detail.fixture';
import { manualObservation } from './fixtures/geo.fixture';

const canonicalDetailRoute = `/geo/observations/${detailIds.selected}`;
const frozenCorrectionRoute = `/geo/observations/${detailIds.selected}/correct`;

test('直接访问旧版 /geo/observations/:id/correct 书签自动重定向至历史观测详情页', async ({
  page,
  geoDetailApi,
}) => {
  const correctionContextRequests: string[] = [];
  page.on('request', (request) => {
    if (request.url().includes('/correction-context')) {
      correctionContextRequests.push(request.url());
    }
  });

  await page.goto(frozenCorrectionRoute);
  await expect(page).toHaveURL(canonicalDetailRoute);
  await expect(page.getByRole('heading', { level: 1, name: manualObservation.query_text }))
    .toBeVisible();
  await expect(page.getByText('GEO 历史观测详情')).toBeVisible();
  expect(correctionContextRequests).toEqual([]);
  expect(geoDetailApi.detailRequests.some(
    (request) => request.pathname === `/api/v1/geo-observations/${detailIds.selected}/detail`,
  )).toBe(true);
});
