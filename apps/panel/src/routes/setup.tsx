import { Alert, Button, Container, PasswordInput, Stack, TextInput } from '@mantine/core';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { createFileRoute, useNavigate } from '@tanstack/react-router';
import { useState, type FormEvent } from 'react';

import { submitSetup } from '../api/auth.ts';
import { queryKeys } from '../api/queryKeys.ts';
import { PageTitle } from '../components/PageTitle.tsx';
import { errorText, useT, type TranslationKey } from '../i18n/index.ts';

function validateSetup(
  token: string,
  username: string,
  password: string,
  repeatPassword: string,
): TranslationKey | null {
  if (token.trim().length === 0) return 'setup.tokenRequired';
  const nameLength = username.trim().length;
  if (nameLength < 3 || nameLength > 32) return 'setup.usernameRule';
  if (password.length < 12) return 'setup.passwordRule';
  if (password !== repeatPassword) return 'setup.passwordMismatch';
  return null;
}

function SetupPage() {
  const t = useT();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [token, setToken] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [repeatPassword, setRepeatPassword] = useState('');
  const [validationKey, setValidationKey] = useState<TranslationKey | null>(null);

  const mutation = useMutation({
    mutationFn: submitSetup,
    onSuccess: async () => {
      await Promise.all([
        queryClient.resetQueries({ queryKey: queryKeys.setup }),
        queryClient.resetQueries({ queryKey: queryKeys.me }),
      ]);
      await navigate({ to: '/' });
    },
  });

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const errorKey = validateSetup(token, username, password, repeatPassword);
    if (errorKey !== null) {
      setValidationKey(errorKey);
      return;
    }
    setValidationKey(null);
    mutation.mutate({ token: token.trim(), username: username.trim(), password });
  };

  return (
    <Container size="xs" py="xl">
      <PageTitle titleKey="page.setup" />
      <form onSubmit={handleSubmit} noValidate>
        <Stack mt="lg">
          {validationKey !== null ? <Alert color="red">{t(validationKey)}</Alert> : null}
          {mutation.error !== null ? <Alert color="red">{errorText(t, mutation.error)}</Alert> : null}
          <TextInput
            label={t('setup.token')}
            description={t('setup.tokenHint')}
            value={token}
            onChange={(event) => setToken(event.currentTarget.value)}
            autoComplete="off"
          />
          <TextInput
            label={t('setup.username')}
            value={username}
            onChange={(event) => setUsername(event.currentTarget.value)}
            autoComplete="username"
          />
          <PasswordInput
            label={t('setup.password')}
            value={password}
            onChange={(event) => setPassword(event.currentTarget.value)}
            autoComplete="new-password"
          />
          <PasswordInput
            label={t('setup.repeatPassword')}
            value={repeatPassword}
            onChange={(event) => setRepeatPassword(event.currentTarget.value)}
            autoComplete="new-password"
          />
          <Button type="submit" loading={mutation.isPending}>
            {t('setup.submit')}
          </Button>
        </Stack>
      </form>
    </Container>
  );
}

export const Route = createFileRoute('/setup')({ component: SetupPage });
