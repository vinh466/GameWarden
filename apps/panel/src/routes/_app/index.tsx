import { createFileRoute } from '@tanstack/react-router';

import { PageTitle } from '../../components/PageTitle.tsx';

function DashboardPage() {
  return <PageTitle titleKey="page.dashboard" />;
}

export const Route = createFileRoute('/_app/')({ component: DashboardPage });
