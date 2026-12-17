import { Container } from '@mantine/core';
import { createFileRoute } from '@tanstack/react-router';

import { PageTitle } from '../components/PageTitle.tsx';

function SetupPage() {
  return (
    <Container size="xs" py="xl">
      <PageTitle titleKey="page.setup" />
    </Container>
  );
}

export const Route = createFileRoute('/setup')({ component: SetupPage });
