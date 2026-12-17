import { Button, Card, Group, Stack, Text } from '@mantine/core';
import { useMutation } from '@tanstack/react-query';
import { useEffect, useReducer, useRef } from 'react';

import { ApiError, client } from '../api/client.ts';
import { errorText, useT } from '../i18n/index.ts';
import { createRevealState, revealReducer, startRevealTimer } from '../lib/reveal.ts';
import { CopyButton } from './InstanceOverview.tsx';
import { useToaster } from './Toaster.tsx';

export interface SecretKeyEntry {
  key: string;
  env: string | null;
}

export interface SecretsPanelProps {
  instanceId: string;
  secretKeys: readonly SecretKeyEntry[];
}

export function SecretsPanel({ instanceId, secretKeys }: SecretsPanelProps) {
  const t = useT();
  const { showToast } = useToaster();
  const [reveal, dispatch] = useReducer(revealReducer, createRevealState());
  const instanceIdRef = useRef(instanceId);
  instanceIdRef.current = instanceId;

  useEffect(() => {
    if (reveal.revealed === null) return;
    const timer = startRevealTimer(() => dispatch({ type: 'hide' }));
    return () => timer.cancel();
  }, [reveal]);

  useEffect(() => {
    dispatch({ type: 'hide' });
    return () => {
      dispatch({ type: 'hide' });
    };
  }, [instanceId]);

  const revealMutation = useMutation({
    mutationFn: async (key: string): Promise<void> => {
      const requestedInstanceId = instanceId;
      const { data } = await client.POST('/api/v1/instances/{id}/secrets/{key}/reveal', {
        params: { path: { id: requestedInstanceId, key } },
      });
      if (data === undefined) {
        throw new ApiError('internal', 'Empty response from reveal secret', undefined);
      }
      if (instanceIdRef.current !== requestedInstanceId) return;
      dispatch({ type: 'show', key, value: data.value });
    },
    gcTime: 0,
    onError: (error) => {
      showToast({ title: t('secrets.revealFailed'), message: errorText(t, error), color: 'red' });
    },
  });

  if (secretKeys.length === 0) {
    return (
      <Text c="dimmed" size="sm">
        {t('secrets.none')}
      </Text>
    );
  }

  return (
    <Stack gap="sm">
      {secretKeys.map((entry) => {
        const revealed = reveal.revealed?.key === entry.key ? reveal.revealed : null;
        return (
          <Card key={entry.key} withBorder padding="sm">
            <Stack gap="xs">
              <Group justify="space-between" align="flex-start" wrap="wrap" gap="xs">
                <Stack gap={2}>
                  <Text size="sm" c="dimmed">
                    {t('secrets.key')}
                  </Text>
                  <Text fw={600} ff="monospace">
                    {entry.key}
                  </Text>
                  <Text size="xs" c="dimmed">
                    {t('secrets.env')}:{' '}
                    {entry.env === null ? (
                      t('secrets.noEnv')
                    ) : (
                      <span style={{ fontFamily: 'monospace' }}>{entry.env}</span>
                    )}
                  </Text>
                </Stack>
                <Button
                  size="compact-sm"
                  variant="default"
                  loading={revealMutation.isPending && revealMutation.variables === entry.key}
                  disabled={revealMutation.isPending}
                  onClick={() => revealMutation.mutate(entry.key)}
                >
                  {t('secrets.reveal')}
                </Button>
              </Group>
              {revealed === null ? null : (
                <Stack gap={4}>
                  <Group gap="xs" align="center" wrap="wrap">
                    <Text size="sm" ff="monospace" style={{ wordBreak: 'break-all' }}>
                      {revealed.value}
                    </Text>
                    <CopyButton
                      value={revealed.value}
                      label={t('secrets.copyValue')}
                      copiedKey="secrets.copied"
                      failedKey="secrets.copyFailed"
                    />
                  </Group>
                  <Text size="xs" c="dimmed">
                    {t('secrets.autoHide')}
                  </Text>
                </Stack>
              )}
            </Stack>
          </Card>
        );
      })}
    </Stack>
  );
}
