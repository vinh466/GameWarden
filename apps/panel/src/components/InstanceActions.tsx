import { Button, Group, Stack, Text } from '@mantine/core';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { InstanceSummary } from '@gamewarden/contracts';

import { ApiError, client } from '../api/client.ts';
import { queryKeys } from '../api/queryKeys.ts';
import { useT, type TranslationKey } from '../i18n/index.ts';
import {
  ACTION_NAMES,
  actionErrorText,
  actionReasonText,
  availableActions,
  type InstanceAction,
} from '../lib/actions.ts';
import { useToaster } from './Toaster.tsx';

const ACTION_LABEL_KEYS: Record<InstanceAction, TranslationKey> = {
  start: 'action.start',
  stop: 'action.stop',
  restart: 'action.restart',
  install: 'action.install',
};

async function runInstanceAction(id: string, action: InstanceAction): Promise<void> {
  const { data } = await client.POST('/api/v1/instances/{id}/actions/{action}', {
    params: { path: { id, action } },
  });
  if (data === undefined) {
    throw new ApiError('internal', `Empty response from POST /instances/${id}/actions/${action}`, undefined);
  }
}

export function InstanceActions({ instance }: { instance: InstanceSummary }) {
  const t = useT();
  const queryClient = useQueryClient();
  const { showToast } = useToaster();
  const actions = availableActions(instance);
  const mutation = useMutation({
    mutationFn: (action: InstanceAction) => runInstanceAction(instance.id, action),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.instances });
      void queryClient.invalidateQueries({ queryKey: queryKeys.instance(instance.id) });
    },
    onError: (error) => {
      showToast({
        title: t('action.failed'),
        message: actionErrorText(t, error, instance),
        color: 'red',
      });
    },
  });

  const busyReason =
    actions.start.reasonKey === 'action.busy' ? actionReasonText(t, actions.start, instance) : undefined;

  return (
    <Stack gap="xs">
      <Group gap="xs" wrap="wrap">
        {ACTION_NAMES.map((action) => {
          if (action === 'install' && instance.state !== 'not-installed') return null;
          const availability = actions[action];
          const reason = actionReasonText(t, availability, instance);
          const loading = mutation.isPending && mutation.variables === action;
          return (
            <Button
              key={action}
              size="compact-sm"
              variant={action === 'install' ? 'filled' : action === 'stop' ? 'light' : 'default'}
              color={action === 'stop' ? 'red' : undefined}
              disabled={!availability.enabled || mutation.isPending}
              loading={loading}
              title={reason}
              onClick={() => mutation.mutate(action)}
            >
              {t(ACTION_LABEL_KEYS[action])}
            </Button>
          );
        })}
      </Group>
      {busyReason === undefined ? null : (
        <Text size="xs" c="dimmed" role="status">
          {busyReason}
        </Text>
      )}
    </Stack>
  );
}
