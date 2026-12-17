import { createFileRoute } from '@tanstack/react-router';

import { PageTitle } from '../../../components/PageTitle.tsx';

function NewInstancePage() {
  return <PageTitle titleKey="page.instanceNew" />;
}

export const Route = createFileRoute('/_app/instances/new')({ component: NewInstancePage });
