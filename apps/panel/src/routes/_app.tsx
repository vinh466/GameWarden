import { Alert, AppShell, Burger, Button, Group, NavLink, Text } from '@mantine/core';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Link, Outlet, createFileRoute, redirect, useNavigate, useRouterState } from '@tanstack/react-router';
import { useState } from 'react';

import { fetchMe, fetchSetupStatus, logout } from '../api/auth.ts';
import { ApiError, loginRedirectUrl } from '../api/client.ts';
import { useLiveEvents } from '../api/events.ts';
import { queryKeys } from '../api/queryKeys.ts';
import { ConnectionBanner } from '../components/ConnectionBanner.tsx';
import { LanguageSwitch } from '../components/LanguageSwitch.tsx';
import { errorText, useT } from '../i18n/index.ts';

function AppLayout() {
  const t = useT();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [opened, setOpened] = useState(false);
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const connectionLost = useLiveEvents();
  const close = () => setOpened(false);

  const signOut = useMutation({
    mutationFn: logout,
    onSuccess: async () => {
      queryClient.clear();
      await navigate({ to: '/login' });
    },
  });

  return (
    <AppShell
      header={{ height: 56 }}
      navbar={{ width: 240, breakpoint: 'sm', collapsed: { mobile: !opened } }}
      padding="md"
    >
      <AppShell.Header>
        <Group h="100%" px="md" justify="space-between">
          <Group gap="sm">
            <Burger
              opened={opened}
              onClick={() => setOpened((value) => !value)}
              hiddenFrom="sm"
              size="sm"
              aria-expanded={opened}
              aria-label={t('nav.toggle')}
            />
            <Text fw={700}>{t('app.name')}</Text>
          </Group>
          <Group gap="sm">
            <LanguageSwitch />
            <Button variant="subtle" size="compact-sm" loading={signOut.isPending} onClick={() => signOut.mutate()}>
              {t('auth.signOut')}
            </Button>
          </Group>
        </Group>
      </AppShell.Header>
      <AppShell.Navbar p="md">
        <NavLink component={Link} to="/" label={t('nav.dashboard')} active={pathname === '/'} onClick={close} />
        <NavLink
          component={Link}
          to="/jobs"
          label={t('nav.jobs')}
          active={pathname.startsWith('/jobs')}
          onClick={close}
        />
        <NavLink
          component={Link}
          to="/activity"
          label={t('nav.activity')}
          active={pathname.startsWith('/activity')}
          onClick={close}
        />
        <NavLink
          component={Link}
          to="/settings"
          label={t('nav.settings')}
          active={pathname.startsWith('/settings')}
          onClick={close}
        />
      </AppShell.Navbar>
      <AppShell.Main>
        <ConnectionBanner visible={connectionLost} />
        {signOut.error !== null ? (
          <Alert color="red" mb="md">
            {errorText(t, signOut.error)}
          </Alert>
        ) : null}
        <Outlet />
      </AppShell.Main>
    </AppShell>
  );
}

export const Route = createFileRoute('/_app')({
  beforeLoad: async ({ context, location }) => {
    const setup = await context.queryClient.ensureQueryData({
      queryKey: queryKeys.setup,
      queryFn: fetchSetupStatus,
    });
    if (setup.needed) {
      redirect({ to: '/setup', throw: true });
    }
    try {
      await context.queryClient.ensureQueryData({
        queryKey: queryKeys.me,
        queryFn: fetchMe,
      });
    } catch (error) {
      if (error instanceof ApiError && error.code === 'unauthenticated') {
        redirect({ href: loginRedirectUrl(location.pathname, location.searchStr), throw: true });
      }
      throw error;
    }
  },
  component: AppLayout,
});
