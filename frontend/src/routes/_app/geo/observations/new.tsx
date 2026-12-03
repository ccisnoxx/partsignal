import { createFileRoute, redirect } from '@tanstack/react-router';

import { newGeoObservationSearchSchema } from '@/domains/geo/new-geo-observation.model';

/**
 * 旧版人工观测新建路由已由后端永久冻结（HTTP 410 LEGACY_OBSERVATION_ENTRY_FROZEN）。
 * 保留路由并将旧书签/旧链接直接重定向至统一录入入口「今日监测」。
 */
export const Route = createFileRoute('/_app/geo/observations/new')({
  validateSearch: newGeoObservationSearchSchema,
  beforeLoad: () => {
    throw redirect({
      to: '/geo/today',
      replace: true,
    });
  },
  staticData: { breadcrumb: '今日监测' },
  component: () => null,
});
