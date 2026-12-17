import { Container } from '@mantine/core';
import { createFileRoute } from '@tanstack/react-router';

import { PageTitle } from '../components/PageTitle.tsx';

function LoginPage() {
  return (
    <Container size="xs" py="xl">
      <PageTitle titleKey="page.login" />
    </Container>
  );
}

export const Route = createFileRoute('/login')({ component: LoginPage });
