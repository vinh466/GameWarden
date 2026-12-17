import { Alert, Button, Code, Container, PasswordInput, Stack, TextInput } from '@mantine/core';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { createFileRoute, useNavigate } from '@tanstack/react-router';
import { useRef, useState, type FormEvent } from 'react';

import { submitSetup } from '../api/auth.ts';
import { ApiError } from '../api/client.ts';
import { queryKeys } from '../api/queryKeys.ts';
import { PageTitle } from '../components/PageTitle.tsx';
import { errorText, useT, type TranslationKey } from '../i18n/index.ts';

type SetupField = 'token' | 'username' | 'password' | 'repeatPassword';
type SetupErrors = Partial<Record<SetupField, TranslationKey>>;

const SETUP_FIELDS: readonly SetupField[] = ['token', 'username', 'password', 'repeatPassword'];

function validateSetup(token: string, username: string, password: string, repeatPassword: string): SetupErrors {
  const errors: SetupErrors = {};
  if (token.trim().length === 0) errors.token = 'setup.tokenRequired';
  const nameLength = username.trim().length;
  if (nameLength < 3 || nameLength > 32) errors.username = 'setup.usernameRule';
  if (password.length < 12) errors.password = 'setup.passwordRule';
  if (password !== repeatPassword) errors.repeatPassword = 'setup.passwordMismatch';
  return errors;
}

function SetupPage() {
  const t = useT();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const tokenRef = useRef<HTMLInputElement>(null);
  const usernameRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const repeatPasswordRef = useRef<HTMLInputElement>(null);
  const [token, setToken] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [repeatPassword, setRepeatPassword] = useState('');
  const [fieldErrors, setFieldErrors] = useState<SetupErrors>({});

  const mutation = useMutation({
    mutationFn: submitSetup,
    gcTime: 0,
    onSuccess: async () => {
      await Promise.all([
        queryClient.resetQueries({ queryKey: queryKeys.setup }),
        queryClient.resetQueries({ queryKey: queryKeys.me }),
      ]);
      await navigate({ to: '/' });
    },
  });

  const focusField = (field: SetupField) => {
    switch (field) {
      case 'token':
        tokenRef.current?.focus();
        break;
      case 'username':
        usernameRef.current?.focus();
        break;
      case 'password':
        passwordRef.current?.focus();
        break;
      case 'repeatPassword':
        repeatPasswordRef.current?.focus();
        break;
    }
  };

  const clearFieldError = (field: SetupField) => {
    setFieldErrors((current) => {
      if (current[field] === undefined) return current;
      const next = { ...current };
      delete next[field];
      return next;
    });
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const errors = validateSetup(token, username, password, repeatPassword);
    setFieldErrors(errors);
    const firstInvalid = SETUP_FIELDS.find((field) => errors[field] !== undefined);
    if (firstInvalid !== undefined) {
      focusField(firstInvalid);
      return;
    }
    mutation.mutate({ token: token.trim(), username: username.trim(), password });
  };

  const serverError =
    mutation.error === null
      ? null
      : mutation.error instanceof ApiError && mutation.error.code === 'unauthenticated'
        ? t('setup.invalidToken')
        : errorText(t, mutation.error);

  return (
    <Container size="xs" py="xl">
      <PageTitle titleKey="page.setup" />
      <form onSubmit={handleSubmit} noValidate>
        <Stack mt="lg">
          {serverError !== null ? <Alert color="red">{serverError}</Alert> : null}
          <TextInput
            ref={tokenRef}
            label={t('setup.token')}
            description={
              <>
                {t('setup.tokenHint')} <Code>{t('setup.tokenCommand')}</Code>
              </>
            }
            error={fieldErrors.token === undefined ? undefined : t(fieldErrors.token)}
            value={token}
            onChange={(event) => {
              setToken(event.currentTarget.value);
              clearFieldError('token');
            }}
            autoComplete="off"
          />
          <TextInput
            ref={usernameRef}
            label={t('setup.username')}
            error={fieldErrors.username === undefined ? undefined : t(fieldErrors.username)}
            value={username}
            onChange={(event) => {
              setUsername(event.currentTarget.value);
              clearFieldError('username');
            }}
            autoComplete="username"
          />
          <PasswordInput
            ref={passwordRef}
            label={t('setup.password')}
            error={fieldErrors.password === undefined ? undefined : t(fieldErrors.password)}
            // Mantine 9.9 PasswordInput sets data-invalid but not aria-invalid on its inner input.
            aria-invalid={fieldErrors.password !== undefined || undefined}
            value={password}
            onChange={(event) => {
              setPassword(event.currentTarget.value);
              clearFieldError('password');
            }}
            autoComplete="new-password"
          />
          <PasswordInput
            ref={repeatPasswordRef}
            label={t('setup.repeatPassword')}
            error={fieldErrors.repeatPassword === undefined ? undefined : t(fieldErrors.repeatPassword)}
            // Mantine 9.9 PasswordInput sets data-invalid but not aria-invalid on its inner input.
            aria-invalid={fieldErrors.repeatPassword !== undefined || undefined}
            value={repeatPassword}
            onChange={(event) => {
              setRepeatPassword(event.currentTarget.value);
              clearFieldError('repeatPassword');
            }}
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
