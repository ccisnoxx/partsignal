import { createFileRoute } from '@tanstack/react-router';

import { dashboardSearchSchema } from '@/domains/geo-dashboard/leadership-dashboard.model';
import { LeadershipDashboardPage } from '@/domains/geo-dashboard/leadership-dashboard-page';

export const Route = createFileRoute('/_app/geo/dashboard')({
  staticData: { navId: 'geo-dashboard', breadcrumb: '效果总览' },
  validateSearch: dashboardSearchSchema,
  component: GeoDashboardRoute,
});

function GeoDashboardRoute() {
  const { auth } = Route.useRouteContext();
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const canOperate = auth.user?.account_type !== 'VIEWER';
  return (
    <LeadershipDashboardPage
      canOperate={canOperate}
      csrfToken={auth.csrfToken}
      onSearchChange={(next) => void navigate({ search: next, replace: true })}
      search={search}
    />
  );
}
