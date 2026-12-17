import { Alert, Button, Group, Modal, Stack, Text } from '@mantine/core';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { InstanceDetail } from '@gamewarden/contracts';
import { useState } from 'react';

import { ApiError, client } from '../api/client.ts';
import { queryKeys } from '../api/queryKeys.ts';
import { errorKey, useT, type TranslationKey } from '../i18n/index.ts';
import { actionErrorText } from '../lib/actions.ts';
import { canUpdateImage, imageUpdateView } from '../lib/image-update.ts';

/** The image line of the overview: update offer with a confirm modal, the older-image note, the kept error. */
export function ImageUpdate({ instance }: { instance: InstanceDetail }) {
  const t = useT();
  const queryClient = useQueryClient();
  const [opened, setOpened] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const view = imageUpdateView(instance);
  const lastError = instance.lastImageUpdateError;

  const mutation = useMutation({
    mutationFn: async () => {
      const { data } = await client.POST('/api/v1/instances/{id}/actions/{action}', {
        params: { path: { id: instance.id, action: 'update-image' } },
      });
      if (data === undefined) throw new ApiError('internal', 'Empty response from update-image', undefined);
    },
    gcTime: 0,
    onSuccess: () => {
      setOpened(false);
      void queryClient.invalidateQueries({ queryKey: queryKeys.instances });
      void queryClient.invalidateQueries({ queryKey: queryKeys.instance(instance.id) });
    },
    onError: (error) => setErrorMessage(`${t('imageUpdate.failed')}: ${actionErrorText(t, error, instance)}`),
  });

  const close = () => {
    if (mutation.isPending) return;
    setOpened(false);
    setErrorMessage(null);
  };

  return (
    <Stack gap="xs">
      {view === 'available' ? (
        <Alert color="blue" p="xs" role="status">
          <Group justify="space-between" align="center" wrap="wrap" gap="xs">
            <Text size="sm">
              {t('imageUpdate.available', { from: instance.image, to: instance.adapterImage ?? '' })}
            </Text>
            <Button
              size="compact-sm"
              disabled={!canUpdateImage(instance)}
              onClick={() => {
                setErrorMessage(null);
                setOpened(true);
              }}
            >
              {t('imageUpdate.open')}
            </Button>
          </Group>
        </Alert>
      ) : null}
      {view === 'older' ? (
        <Text size="sm" c="dimmed" role="status">
          {t('imageUpdate.older', { image: instance.adapterImage ?? '' })}
        </Text>
      ) : null}
      {lastError === null ? null : (
        <Alert color="red" p="xs" role="alert">
          {t('imageUpdate.lastError', {
            code:
              errorKey(lastError.code) === undefined ? lastError.code : t(errorKey(lastError.code) as TranslationKey),
            message: lastError.message,
          })}
        </Alert>
      )}

      <Modal
        opened={opened}
        onClose={close}
        title={t('imageUpdate.title')}
        centered
        closeOnClickOutside={!mutation.isPending}
        closeOnEscape={!mutation.isPending}
      >
        <Stack gap="md">
          <Text size="sm" ff="monospace">
            {t('imageUpdate.available', { from: instance.image, to: instance.adapterImage ?? '' })}
          </Text>
          {/* Players online: deferred. There is no players read API yet (adapters get `commands.players` in M5-06). */}
          <Text size="sm">{t('imageUpdate.body')}</Text>
          <Text size="sm" c="dimmed">
            {t('imageUpdate.noAnnouncement')}
          </Text>
          {errorMessage === null ? null : (
            <Alert color="red" role="alert">
              {errorMessage}
            </Alert>
          )}
          <Group justify="flex-end">
            <Button variant="default" onClick={close} disabled={mutation.isPending}>
              {t('imageUpdate.cancel')}
            </Button>
            <Button onClick={() => mutation.mutate()} loading={mutation.isPending}>
              {t('imageUpdate.confirm')}
            </Button>
          </Group>
        </Stack>
      </Modal>
    </Stack>
  );
}
