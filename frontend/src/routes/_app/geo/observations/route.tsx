import { createFileRoute, Outlet } from '@tanstack/react-router';

export const Route = createFileRoute('/_app/geo/observations')({
  staticData: { navId: 'geo-observations', breadcrumb: '历史观测' },
  component: Outlet,
});
