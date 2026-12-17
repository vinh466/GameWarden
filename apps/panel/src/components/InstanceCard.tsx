import { ActionIcon, Alert, Anchor, Badge, Card, Group, Loader, Stack, Text } from '@mantine/core';
import { useLinkProps } from '@tanstack/react-router';
import type { InstanceSummary } from '@gamewarden/contracts';

import { useT } from '../i18n/index.ts';
import { jobKindKey } from '../lib/actions.ts';
import { copyText } from '../lib/clipboard.ts';
import { InstanceActions } from './InstanceActions.tsx';
import { StateBadge } from './StateBadge.tsx';
import { useToaster } from './Toaster.tsx';

function progressPercent(progress: number | null): number | null {
  if (progress === null || !Number.isFinite(progress)) return null;
  return Math.min(100, Math.max(0, Math.round(progress)));
}

function CopyIcon() {
  return (
    <svg
      width={14}
      height={14}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="9" y="9" width="13" height="13" rx="2" />
      <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
    </svg>
  );
}

export function InstanceCard({ instance }: { instance: InstanceSummary }) {
  const t = useT();
  const { showToast } = useToaster();
  const address = instance.connectAddress;
  const busyProgress = instance.activeJob === null ? null : progressPercent(instance.activeJob.progress);
  const portsText =
    instance.ports.length === 0
      ? t('instance.noPorts')
      : instance.ports.map((port) => `${port.host}/${port.protocol}`).join(', ');
  const nameLinkProps = useLinkProps({ to: '/instances/$id', params: { id: instance.id } });

  const handleCopy = async (value: string): Promise<void> => {
    const ok = await copyText(value);
    showToast({
      message: ok ? t('instance.copied') : t('instance.copyFailed'),
      color: ok ? 'green' : 'red',
    });
  };

  return (
    <Card withBorder padding="md" radius="md">
      <Stack gap="sm">
        <Group justify="space-between" align="flex-start" wrap="wrap" gap="xs">
          <Stack gap={2}>
            <Anchor {...nameLinkProps} fw={700} size="lg">
              {instance.name}
            </Anchor>
            <Text size="sm" c="dimmed">
              {instance.adapterName}
            </Text>
          </Stack>
          <Group gap={6} wrap="wrap">
            <StateBadge state={instance.state} />
            {instance.activeJob === null ? null : (
              <Badge
                color="blue"
                variant="outline"
                leftSection={<Loader size={12} color="blue" role="status" aria-label={t('state.working')} />}
              >
                {busyProgress === null
                  ? t(jobKindKey(instance.activeJob.kind))
                  : t('instance.jobProgress', {
                      kind: t(jobKindKey(instance.activeJob.kind)),
                      progress: busyProgress,
                    })}
              </Badge>
            )}
          </Group>
        </Group>

        {instance.flags.includes('unhealthy') ? (
          <Alert color="yellow" p="xs" role="status">
            {t('instance.unhealthy')}
          </Alert>
        ) : null}

        <Stack gap={4}>
          <Group gap="xs" wrap="wrap">
            <Text size="sm" c="dimmed">
              {t('instance.ports')}:
            </Text>
            <Text size="sm">{portsText}</Text>
          </Group>
          <Group gap="xs" wrap="wrap">
            <Text size="sm" c="dimmed">
              {t('instance.connectAddress')}:
            </Text>
            {address === null ? (
              <Text size="sm" c="dimmed">
                {t('instance.noAddress')}
              </Text>
            ) : (
              <>
                <Text size="sm" ff="monospace">
                  {address}
                </Text>
                <ActionIcon
                  variant="subtle"
                  size="sm"
                  aria-label={t('instance.copyAddress')}
                  title={t('instance.copyAddress')}
                  onClick={() => void handleCopy(address)}
                >
                  <CopyIcon />
                </ActionIcon>
              </>
            )}
          </Group>
        </Stack>

        <InstanceActions instance={instance} />
      </Stack>
    </Card>
  );
}
