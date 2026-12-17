import { Alert, Button, Container, PasswordInput, Stack, TextInput } from '@mantine/core';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { createFileRoute, useNavigate } from '@tanstack/react-router';
import { useState, type FormEvent } from 'react';

import { login, retryAfterMinutes, safeNextPath } from '../api/auth.ts';
import { queryKeys } from '../api/queryKeys.ts';
import { PageTitle } from '../components/PageTitle.tsx';
import { errorText, useT, type TranslationKey } from '../i18n/index.ts';

type LoginSearch = { next?: string };

function LoginPage() {
  const t = useT();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { next } = Route.useSearch();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [validationKey, setValidationKey] = useState<TranslationKey | null>(null);

  const mutation = useMutation({
    mutationFn: login,
    onSuccess: async () => {
      await Promise.all([
        queryClient.resetQueries({ queryKey: queryKeys.setup }),
        queryClient.resetQueries({ queryKey: queryKeys.me }),
      ]);
      await navigate({ href: safeNextPath(next) ?? '/' });
    },
  });

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (username.trim().length === 0 || password.length === 0) {
      setValidationKey('login.required');
      return;
    }
    setValidationKey(null);
    mutation.mutate({ username: username.trim(), password });
  };

  const retryMinutes = retryAfterMinutes(mutation.error);
  const serverError =
    mutation.error === null
      ? null
      : retryMinutes === undefined
        ? errorText(t, mutation.error)
        : t('login.tooManyAttempts', { minutes: retryMinutes });

  return (
    <Container size="xs" py="xl">
      <PageTitle titleKey="page.login" />
      <form onSubmit={handleSubmit} noValidate>
        <Stack mt="lg">
          {validationKey !== null ? <Alert color="red">{t(validationKey)}</Alert> : null}
          {serverError !== null ? <Alert color="red">{serverError}</Alert> : null}
          <TextInput
            label={t('login.username')}
            value={username}
            onChange={(event) => setUsername(event.currentTarget.value)}
            autoComplete="username"
          />
          <PasswordInput
            label={t('login.password')}
            value={password}
            onChange={(event) => setPassword(event.currentTarget.value)}
            autoComplete="current-password"
          />
          <Button type="submit" loading={mutation.isPending}>
            {t('login.submit')}
          </Button>
        </Stack>
      </form>
    </Container>
  );
}

export const Route = createFileRoute('/login')({
  validateSearch: (search: Record<string, unknown>): LoginSearch => {
    const next = safeNextPath(search.next);
    return next === undefined ? {} : { next };
  },
  component: LoginPage,
});
