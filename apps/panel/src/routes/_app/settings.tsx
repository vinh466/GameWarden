import { Alert, Card, Loader, Stack, Text, Title } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { createFileRoute } from '@tanstack/react-router';
import type { HealthResponse } from '@gamewarden/contracts';

import { ApiError, client } from '../../api/client.ts';
import { queryKeys } from '../../api/queryKeys.ts';
import { DoctorPanel } from '../../components/DoctorPanel.tsx';
import { PageTitle } from '../../components/PageTitle.tsx';
import { TokensPanel } from '../../components/TokensPanel.tsx';
import { errorText, useT } from '../../i18n/index.ts';

async function fetchHealth(): Promise<HealthResponse> {
  const { data } = await client.GET('/api/v1/health');
  if (data === undefined) throw new ApiError('internal', 'Empty response from GET /health', undefined);
  return data;
}

function SettingsPage() {
  const t = useT();
  const healthQuery = useQuery({ queryKey: queryKeys.health, queryFn: fetchHealth });
  const health = healthQuery.data;
  const errorMessage = healthQuery.error === null ? null : errorText(t, healthQuery.error);

  return (
    <Stack gap="lg">
      <PageTitle titleKey="page.settings" />

      <Card withBorder padding="md">
        <Stack gap="sm">
          <Title order={2} size="h4">
            {t('settings.coreTitle')}
          </Title>
          {errorMessage === null ? null : (
            <Alert color="red" role="alert">
              {errorMessage}
            </Alert>
          )}
          {healthQuery.isPending ? <Loader aria-label={t('common.loading')} role="status" /> : null}
          {health === undefined ? null : (
            <Stack gap={4}>
              <Text size="sm">
                <Text span c="dimmed">
                  {t('settings.coreVersion')}:{' '}
                </Text>
                {health.version}
              </Text>
              <Text size="sm">
                <Text span c="dimmed">
                  {t('settings.coreRevision')}:{' '}
                </Text>
                {health.revision}
              </Text>
              <Text size="sm">
                <Text span c="dimmed">
                  {t('settings.coreId')}:{' '}
                </Text>
                <Text span ff="monospace">
                  {health.coreId}
                </Text>
              </Text>
            </Stack>
          )}
        </Stack>
      </Card>

      <TokensPanel />
      <DoctorPanel />
    </Stack>
  );
}

export const Route = createFileRoute('/_app/settings')({ component: SettingsPage });
