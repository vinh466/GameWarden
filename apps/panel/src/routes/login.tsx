import { Alert, Button, Container, PasswordInput, Stack, TextInput } from '@mantine/core';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { createFileRoute, useNavigate } from '@tanstack/react-router';
import { useRef, useState, type FormEvent } from 'react';

import { login, retryAfterMinutes, safeNextPath } from '../api/auth.ts';
import { ApiError } from '../api/client.ts';
import { queryKeys } from '../api/queryKeys.ts';
import { PageTitle } from '../components/PageTitle.tsx';
import { errorText, useT, type TranslationKey } from '../i18n/index.ts';

type LoginSearch = { next?: string };
type LoginField = 'username' | 'password';
type LoginErrors = Partial<Record<LoginField, TranslationKey>>;

const LOGIN_FIELDS: readonly LoginField[] = ['username', 'password'];

function validateLogin(username: string, password: string): LoginErrors {
  const errors: LoginErrors = {};
  if (username.trim().length === 0) errors.username = 'login.usernameRequired';
  if (password.length === 0) errors.password = 'login.passwordRequired';
  return errors;
}

function LoginPage() {
  const t = useT();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { next } = Route.useSearch();
  const usernameRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [fieldErrors, setFieldErrors] = useState<LoginErrors>({});

  const mutation = useMutation({
    mutationFn: login,
    gcTime: 0,
    onSuccess: async () => {
      await Promise.all([
        queryClient.resetQueries({ queryKey: queryKeys.setup }),
        queryClient.resetQueries({ queryKey: queryKeys.me }),
      ]);
      await navigate({ href: safeNextPath(next) ?? '/' });
    },
  });

  const focusField = (field: LoginField) => {
    if (field === 'username') usernameRef.current?.focus();
    else passwordRef.current?.focus();
  };

  const clearFieldError = (field: LoginField) => {
    setFieldErrors((current) => {
      if (current[field] === undefined) return current;
      const next = { ...current };
      delete next[field];
      return next;
    });
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const errors = validateLogin(username, password);
    setFieldErrors(errors);
    const firstInvalid = LOGIN_FIELDS.find((field) => errors[field] !== undefined);
    if (firstInvalid !== undefined) {
      focusField(firstInvalid);
      return;
    }
    mutation.mutate({ username: username.trim(), password });
  };

  const retryMinutes = retryAfterMinutes(mutation.error);
  const serverError =
    mutation.error === null
      ? null
      : mutation.error instanceof ApiError && mutation.error.code === 'unauthenticated'
        ? t('login.invalidCredentials')
        : retryMinutes !== undefined
          ? t('login.tooManyAttempts', { minutes: retryMinutes })
          : errorText(t, mutation.error);

  return (
    <Container size="xs" py="xl">
      <PageTitle titleKey="page.login" />
      <form onSubmit={handleSubmit} noValidate>
        <Stack mt="lg">
          {serverError !== null ? <Alert color="red">{serverError}</Alert> : null}
          <TextInput
            ref={usernameRef}
            label={t('login.username')}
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
            label={t('login.password')}
            error={fieldErrors.password === undefined ? undefined : t(fieldErrors.password)}
            // Mantine 9.9 PasswordInput sets data-invalid but not aria-invalid on its inner input.
            aria-invalid={fieldErrors.password !== undefined || undefined}
            value={password}
            onChange={(event) => {
              setPassword(event.currentTarget.value);
              clearFieldError('password');
            }}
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
