import { AppShell, Burger, Button, Group, NavLink, Text } from '@mantine/core';
import { Link, Outlet, createFileRoute, useRouterState } from '@tanstack/react-router';
import { useState } from 'react';

import { LanguageSwitch } from '../components/LanguageSwitch.tsx';
import { useT } from '../i18n/index.ts';

function AppLayout() {
  const t = useT();
  const [opened, setOpened] = useState(false);
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const close = () => setOpened(false);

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
            <Button variant="subtle" size="compact-sm">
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
        <Outlet />
      </AppShell.Main>
    </AppShell>
  );
}

export const Route = createFileRoute('/_app')({ component: AppLayout });
