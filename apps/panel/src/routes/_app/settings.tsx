import { createFileRoute } from '@tanstack/react-router';

import { PageTitle } from '../../components/PageTitle.tsx';

function SettingsPage() {
  return <PageTitle titleKey="page.settings" />;
}

export const Route = createFileRoute('/_app/settings')({ component: SettingsPage });
