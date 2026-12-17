import { createFileRoute } from '@tanstack/react-router';

import { PageTitle } from '../../components/PageTitle.tsx';

function JobsPage() {
  return <PageTitle titleKey="page.jobs" />;
}

export const Route = createFileRoute('/_app/jobs')({ component: JobsPage });
