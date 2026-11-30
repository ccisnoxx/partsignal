import { createFileRoute, Navigate } from '@tanstack/react-router';

import { DailyChecklistRunEntryPage } from '@/domains/geo-checklist/daily-checklist-run-entry-page';

export const Route = createFileRoute('/_app/geo/runs_/$runId/manual-entry')({
  staticData: { navId: 'geo-today', breadcrumb: '人工录入' },
  component: GeoRunManualEntryRoute,
});

function GeoRunManualEntryRoute() {
  const { runId } = Route.useParams();
  const { auth } = Route.useRouteContext();
  const navigate = Route.useNavigate();

  if (auth.user?.account_type === 'VIEWER') {
    return <Navigate replace to="/geo/dashboard" />;
  }

  return (
    <DailyChecklistRunEntryPage
      csrfToken={auth.csrfToken}
      onReturnToChecklist={() => void navigate({ to: '/geo/today' })}
      runId={runId}
    />
  );
}
