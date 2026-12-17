import { Alert, Button, Card, Checkbox, Group, Modal, Stack, Text, TextInput } from '@mantine/core';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useState } from 'react';

import { client } from '../api/client.ts';
import { queryKeys } from '../api/queryKeys.ts';
import { useT } from '../i18n/index.ts';
import { canDelete, deleteErrorText, deleteRequestBody } from '../lib/delete.ts';

export interface DeleteInstanceProps {
  instanceId: string;
  name: string;
}

export function DeleteInstance({ instanceId, name }: DeleteInstanceProps) {
  const t = useT();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [opened, setOpened] = useState(false);
  const [purge, setPurge] = useState(false);
  const [confirmName, setConfirmName] = useState('');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const deleteMutation = useMutation({
    mutationFn: async () => {
      await client.DELETE('/api/v1/instances/{id}', {
        params: { path: { id: instanceId } },
        body: deleteRequestBody(purge, confirmName),
      });
    },
    gcTime: 0,
    onSuccess: async () => {
      setOpened(false);
      await queryClient.invalidateQueries({ queryKey: queryKeys.instances });
      await navigate({ to: '/' });
    },
    onError: (error) => {
      setErrorMessage(deleteErrorText(t, error));
    },
  });

  const openModal = () => {
    setPurge(false);
    setConfirmName('');
    setErrorMessage(null);
    setOpened(true);
  };

  const closeModal = () => {
    if (deleteMutation.isPending) return;
    setOpened(false);
    setErrorMessage(null);
  };

  const ready = canDelete({ name, purge, confirmName });

  return (
    <Card withBorder padding="md" style={{ borderColor: 'var(--mantine-color-red-6)' }}>
      <Stack gap="sm">
        <Text fw={600}>{t('delete.dangerTitle')}</Text>
        <Text size="sm" c="dimmed">
          {t('delete.dangerHint')}
        </Text>
        <Group>
          <Button color="red" variant="light" onClick={openModal}>
            {t('delete.open')}
          </Button>
        </Group>
      </Stack>

      <Modal
        opened={opened}
        onClose={closeModal}
        title={t('delete.title')}
        centered
        closeOnClickOutside={!deleteMutation.isPending}
        closeOnEscape={!deleteMutation.isPending}
      >
        <Stack gap="md">
          <Text size="sm">{t('delete.description', { name })}</Text>
          <Checkbox
            label={t('delete.purge')}
            checked={purge}
            disabled={deleteMutation.isPending}
            onChange={(event) => {
              setPurge(event.currentTarget.checked);
              setErrorMessage(null);
            }}
          />
          {purge ? (
            <TextInput
              label={t('delete.confirmLabel', { name })}
              placeholder={name}
              value={confirmName}
              autoComplete="off"
              spellCheck={false}
              disabled={deleteMutation.isPending}
              onChange={(event) => {
                setConfirmName(event.currentTarget.value);
                setErrorMessage(null);
              }}
            />
          ) : null}
          {errorMessage === null ? null : (
            <Alert color="red" role="alert">
              {errorMessage}
            </Alert>
          )}
          <Group justify="flex-end" gap="sm">
            <Button variant="default" onClick={closeModal} disabled={deleteMutation.isPending}>
              {t('delete.cancel')}
            </Button>
            <Button
              color="red"
              disabled={!ready || deleteMutation.isPending}
              loading={deleteMutation.isPending}
              onClick={() => {
                setErrorMessage(null);
                deleteMutation.mutate();
              }}
            >
              {t('delete.button')}
            </Button>
          </Group>
        </Stack>
      </Modal>
    </Card>
  );
}
