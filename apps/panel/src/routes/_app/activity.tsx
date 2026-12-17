import { createFileRoute } from '@tanstack/react-router';

import { PageTitle } from '../../components/PageTitle.tsx';

function ActivityPage() {
  return <PageTitle titleKey="page.activity" />;
}

export const Route = createFileRoute('/_app/activity')({ component: ActivityPage });
