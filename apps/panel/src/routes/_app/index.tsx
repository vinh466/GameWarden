import { Alert, Button, Card, Group, Loader, SimpleGrid, Stack, Text } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { Link, createFileRoute } from '@tanstack/react-router';
import type { InstanceListResponse } from '@gamewarden/contracts';

import { ApiError, client } from '../../api/client.ts';
import { queryKeys } from '../../api/queryKeys.ts';
import { InstanceCard } from '../../components/InstanceCard.tsx';
import { PageTitle } from '../../components/PageTitle.tsx';
import { errorText, useT } from '../../i18n/index.ts';

async function fetchInstances(): Promise<InstanceListResponse> {
  const { data } = await client.GET('/api/v1/instances');
  if (data === undefined) {
    throw new ApiError('internal', 'Empty response from GET /instances', undefined);
  }
  return data;
}

function DashboardPage() {
  const t = useT();
  const { data, error, isPending } = useQuery({
    queryKey: queryKeys.instances,
    queryFn: fetchInstances,
  });
  const instances = data?.instances ?? [];

  return (
    <Stack gap="md">
      <Group justify="space-between" align="center" wrap="wrap">
        <PageTitle titleKey="page.dashboard" />
        {instances.length > 0 ? (
          <Button component={Link} to="/instances/new" size="sm">
            {t('dashboard.create')}
          </Button>
        ) : null}
      </Group>
      {error === null ? null : (
        <Alert color="red" role="alert">
          {errorText(t, error)}
        </Alert>
      )}
      {isPending ? <Loader aria-label={t('common.loading')} role="status" /> : null}
      {data !== undefined && instances.length === 0 ? (
        <Card withBorder padding="lg">
          <Stack align="center" gap="md">
            <Text c="dimmed">{t('dashboard.empty')}</Text>
            <Button component={Link} to="/instances/new">
              {t('dashboard.create')}
            </Button>
          </Stack>
        </Card>
      ) : null}
      {instances.length > 0 ? (
        <SimpleGrid cols={{ base: 1, md: 2, xl: 3 }} spacing="md">
          {instances.map((instance) => (
            <InstanceCard key={instance.id} instance={instance} />
          ))}
        </SimpleGrid>
      ) : null}
    </Stack>
  );
}

export const Route = createFileRoute('/_app/')({ component: DashboardPage });
