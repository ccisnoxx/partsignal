import { createFileRoute, Outlet } from '@tanstack/react-router';

export const Route = createFileRoute('/_app/geo/insights')({
  staticData: { navId: 'geo-insights', breadcrumb: '文章关系洞察' },
  component: Outlet,
});
