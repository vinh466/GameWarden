import { Alert, Badge, Card, Group, Loader, Stack, Text, Title } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import type { DebugDoctorResponse, DoctorCheck } from '@gamewarden/contracts';

import { ApiError, client } from '../api/client.ts';
import { queryKeys } from '../api/queryKeys.ts';
import { en } from '../i18n/en.ts';
import { errorText, useT, type TFunction, type TranslationKey } from '../i18n/index.ts';

const STATUS_STYLES: Record<DoctorCheck['status'], { color: 'green' | 'yellow' | 'red'; labelKey: TranslationKey }> = {
  ok: { color: 'green', labelKey: 'doctor.status.ok' },
  warn: { color: 'yellow', labelKey: 'doctor.status.warn' },
  fail: { color: 'red', labelKey: 'doctor.status.fail' },
};

async function fetchDoctor(): Promise<DebugDoctorResponse> {
  const { data } = await client.GET('/api/v1/debug/doctor');
  if (data === undefined) throw new ApiError('internal', 'Empty response from GET /debug/doctor', undefined);
  return data;
}

function doctorTitle(t: TFunction, id: string): string {
  const key = `doctor.${id}`;
  return key in en ? t(key as TranslationKey) : id;
}

export function DoctorPanel() {
  const t = useT();
  const doctorQuery = useQuery({ queryKey: queryKeys.doctor, queryFn: fetchDoctor });
  const errorMessage = doctorQuery.error === null ? null : errorText(t, doctorQuery.error);
  const checks = doctorQuery.data ?? [];

  return (
    <Card withBorder padding="md">
      <Stack gap="md">
        <Title order={2} size="h4">
          {t('doctor.title')}
        </Title>
        {errorMessage === null ? null : (
          <Alert color="red" role="alert">
            {errorMessage}
          </Alert>
        )}
        {doctorQuery.isPending ? <Loader aria-label={t('common.loading')} role="status" /> : null}
        {doctorQuery.data !== undefined && checks.length === 0 ? (
          <Text size="sm" c="dimmed">
            {t('doctor.empty')}
          </Text>
        ) : null}
        {checks.length > 0 ? (
          <Stack gap="sm">
            {checks.map((check) => {
              const style = STATUS_STYLES[check.status];
              return (
                <Card
                  key={check.id}
                  withBorder
                  padding="sm"
                  style={{ borderLeft: `4px solid var(--mantine-color-${style.color}-6)` }}
                >
                  <Stack gap={4}>
                    <Group justify="space-between" align="center" wrap="wrap" gap="xs">
                      <Text fw={600}>{doctorTitle(t, check.id)}</Text>
                      <Badge color={style.color} variant="light">
                        {t(style.labelKey)}
                      </Badge>
                    </Group>
                    <Text size="sm">{check.detail}</Text>
                    {check.fix === undefined || check.fix.length === 0 ? null : (
                      <Text size="sm">
                        <Text span fw={600}>
                          {t('doctor.fix')}:{' '}
                        </Text>
                        {check.fix}
                      </Text>
                    )}
                  </Stack>
                </Card>
              );
            })}
          </Stack>
        ) : null}
      </Stack>
    </Card>
  );
}
