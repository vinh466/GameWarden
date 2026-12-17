import { createFileRoute } from '@tanstack/react-router';

import { PageTitle } from '../../../components/PageTitle.tsx';

function InstancePage() {
  return <PageTitle titleKey="page.instance" />;
}

export const Route = createFileRoute('/_app/instances/$id')({ component: InstancePage });
