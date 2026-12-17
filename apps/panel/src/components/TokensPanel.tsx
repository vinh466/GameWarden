import { Alert, Badge, Button, Card, Group, Loader, Modal, Stack, Text, TextInput, Title } from '@mantine/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { TokenCreatedResponse, TokenListResponse, TokenSummary } from '@gamewarden/contracts';
import { useRef, useState, type FormEvent } from 'react';

import { ApiError, client } from '../api/client.ts';
import { queryKeys } from '../api/queryKeys.ts';
import { errorText, useI18n } from '../i18n/index.ts';
import { formatTimestamp } from '../lib/instance.ts';
import { canRevokeToken, normalizeTokenName, tokenNameProblem } from '../lib/tokens.ts';
import { CopyButton } from './InstanceOverview.tsx';
import { useToaster } from './Toaster.tsx';

async function fetchTokens(): Promise<TokenListResponse> {
  const { data } = await client.GET('/api/v1/tokens');
  if (data === undefined) throw new ApiError('internal', 'Empty response from GET /tokens', undefined);
  return data;
}

export function TokensPanel() {
  const { language, t } = useI18n();
  const queryClient = useQueryClient();
  const { showToast } = useToaster();
  const nameRef = useRef<HTMLInputElement>(null);
  const [createOpened, setCreateOpened] = useState(false);
  const [name, setName] = useState('');
  const [nameError, setNameError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [revokeTarget, setRevokeTarget] = useState<TokenSummary | null>(null);

  const tokensQuery = useQuery({ queryKey: queryKeys.tokens, queryFn: fetchTokens });

  const createMutation = useMutation({
    mutationFn: async (tokenName: string): Promise<TokenCreatedResponse> => {
      const { data } = await client.POST('/api/v1/tokens', {
        body: { name: tokenName, scope: 'read' },
      });
      if (data === undefined) throw new ApiError('internal', 'Empty response from POST /tokens', undefined);
      return data;
    },
    gcTime: 0,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.tokens });
    },
    onError: (error) => {
      if (error instanceof ApiError && error.code === 'name-taken') {
        setNameError(t('tokens.nameTaken'));
        setFormError(null);
        nameRef.current?.focus();
        return;
      }
      setFormError(errorText(t, error));
    },
  });

  const revokeMutation = useMutation({
    mutationFn: async (id: string) => {
      await client.DELETE('/api/v1/tokens/{id}', { params: { path: { id } } });
    },
    onSuccess: () => {
      setRevokeTarget(null);
      showToast({ message: t('tokens.revokeSuccess'), color: 'green' });
      void queryClient.invalidateQueries({ queryKey: queryKeys.tokens });
    },
    onError: (error) => {
      setRevokeTarget(null);
      showToast({ title: t('tokens.revokeFailed'), message: errorText(t, error), color: 'red' });
    },
  });

  const openCreate = () => {
    createMutation.reset();
    setName('');
    setNameError(null);
    setFormError(null);
    setCreateOpened(true);
  };

  const closeCreate = () => {
    if (createMutation.isPending) return;
    setCreateOpened(false);
    createMutation.reset();
    setName('');
    setNameError(null);
    setFormError(null);
  };

  const handleCreate = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setFormError(null);
    const problem = tokenNameProblem(name);
    if (problem !== null) {
      setNameError(t(problem === 'required' ? 'tokens.nameRequired' : 'tokens.nameTooLong'));
      nameRef.current?.focus();
      return;
    }
    setNameError(null);
    createMutation.mutate(normalizeTokenName(name));
  };

  const tokens = tokensQuery.data?.tokens ?? [];
  const errorMessage = tokensQuery.error === null ? null : errorText(t, tokensQuery.error);

  return (
    <Card withBorder padding="md">
      <Stack gap="md">
        <Group justify="space-between" align="center" wrap="wrap">
          <Title order={2} size="h4">
            {t('tokens.title')}
          </Title>
          <Button size="compact-sm" onClick={openCreate}>
            {t('tokens.create')}
          </Button>
        </Group>

        {errorMessage === null ? null : (
          <Alert color="red" role="alert">
            {errorMessage}
          </Alert>
        )}
        {tokensQuery.isPending ? <Loader aria-label={t('common.loading')} role="status" /> : null}
        {tokensQuery.data !== undefined && tokens.length === 0 ? (
          <Text size="sm" c="dimmed">
            {t('tokens.empty')}
          </Text>
        ) : null}
        {tokens.length > 0 ? (
          <Stack gap="sm">
            {tokens.map((token) => {
              const active = canRevokeToken(token);
              return (
                <Card key={token.id} withBorder padding="sm">
                  <Stack gap="xs">
                    <Group justify="space-between" align="flex-start" wrap="wrap" gap="xs">
                      <Stack gap={2}>
                        <Text fw={600}>{token.name}</Text>
                        <Text size="sm" c="dimmed">
                          {t('tokens.scope')}: {t('tokens.scope.read')}
                        </Text>
                      </Stack>
                      <Group gap="xs" wrap="wrap">
                        <Badge color={active ? 'green' : 'gray'} variant="light">
                          {t(active ? 'tokens.active' : 'tokens.revoked')}
                        </Badge>
                        {active ? (
                          <Button size="compact-sm" color="red" variant="light" onClick={() => setRevokeTarget(token)}>
                            {t('tokens.revoke')}
                          </Button>
                        ) : null}
                      </Group>
                    </Group>
                    <Group gap="md" wrap="wrap">
                      <Text size="sm">
                        <Text span c="dimmed">
                          {t('tokens.createdAt')}:{' '}
                        </Text>
                        {formatTimestamp(token.createdAt, language)}
                      </Text>
                      <Text size="sm">
                        <Text span c="dimmed">
                          {t('tokens.lastUsedAt')}:{' '}
                        </Text>
                        {formatTimestamp(token.lastUsedAt, language)}
                      </Text>
                    </Group>
                  </Stack>
                </Card>
              );
            })}
          </Stack>
        ) : null}
      </Stack>

      <Modal
        opened={createOpened}
        onClose={closeCreate}
        title={createMutation.data === undefined ? t('tokens.createTitle') : t('tokens.createdTitle')}
        centered
        closeOnClickOutside={!createMutation.isPending && createMutation.data === undefined}
        closeOnEscape={!createMutation.isPending}
      >
        {createMutation.data === undefined ? (
          <form onSubmit={handleCreate} noValidate>
            <Stack gap="md">
              {formError === null ? null : (
                <Alert color="red" role="alert">
                  {formError}
                </Alert>
              )}
              <TextInput
                ref={nameRef}
                label={t('tokens.name')}
                description={t('tokens.nameHint')}
                error={nameError ?? undefined}
                value={name}
                autoComplete="off"
                spellCheck={false}
                disabled={createMutation.isPending}
                onChange={(event) => {
                  setName(event.currentTarget.value);
                  setNameError(null);
                  setFormError(null);
                }}
              />
              <Group justify="flex-end" gap="sm">
                <Button variant="default" disabled={createMutation.isPending} onClick={closeCreate}>
                  {t('tokens.cancel')}
                </Button>
                <Button type="submit" loading={createMutation.isPending}>
                  {t('tokens.create')}
                </Button>
              </Group>
            </Stack>
          </form>
        ) : (
          <Stack gap="md">
            <Alert color="yellow" role="alert">
              {t('tokens.shownOnceWarning')}
            </Alert>
            <Stack gap={4}>
              <Text size="sm" c="dimmed">
                {createMutation.data.name}
              </Text>
              <Group gap="xs" align="center" wrap="wrap">
                <Text size="sm" c="dimmed">
                  {t('tokens.tokenValue')}:
                </Text>
                <Text size="sm" ff="monospace" style={{ wordBreak: 'break-all' }}>
                  {createMutation.data.token}
                </Text>
                <CopyButton
                  value={createMutation.data.token}
                  label={t('tokens.copyToken')}
                  copiedKey="tokens.copied"
                  failedKey="tokens.copyFailed"
                />
              </Group>
            </Stack>
            <Group justify="flex-end">
              <Button onClick={closeCreate}>{t('tokens.done')}</Button>
            </Group>
          </Stack>
        )}
      </Modal>

      <Modal
        opened={revokeTarget !== null}
        onClose={() => {
          if (!revokeMutation.isPending) setRevokeTarget(null);
        }}
        title={t('tokens.revokeTitle')}
        centered
      >
        <Stack gap="md">
          <Text size="sm">{revokeTarget === null ? '' : t('tokens.revokeConfirm', { name: revokeTarget.name })}</Text>
          <Group justify="flex-end" gap="sm">
            <Button variant="default" disabled={revokeMutation.isPending} onClick={() => setRevokeTarget(null)}>
              {t('tokens.revokeCancel')}
            </Button>
            <Button
              color="red"
              loading={revokeMutation.isPending}
              onClick={() => {
                if (revokeTarget !== null) revokeMutation.mutate(revokeTarget.id);
              }}
            >
              {t('tokens.revoke')}
            </Button>
          </Group>
        </Stack>
      </Modal>
    </Card>
  );
}
