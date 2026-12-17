import { ActionIcon, Alert, Anchor, Card, Group, Progress, Stack, Text } from '@mantine/core';
import type { InstanceDetail } from '@gamewarden/contracts';
import { useLinkProps } from '@tanstack/react-router';
import type { ReactNode } from 'react';

import { useI18n, useT, type TranslationKey } from '../i18n/index.ts';
import { jobKindKey } from '../lib/actions.ts';
import { copyText } from '../lib/clipboard.ts';
import { EMPTY_VALUE, faultedReasonText, formatTimestamp } from '../lib/instance.ts';
import { ImageUpdate } from './ImageUpdate.tsx';
import { useToaster } from './Toaster.tsx';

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

export interface CopyButtonProps {
  value: string;
  label: string;
  copiedKey: TranslationKey;
  failedKey: TranslationKey;
}

/** Small copy button shared by the overview and the secrets panel; uses the plain-HTTP fallback from M4-03. */
export function CopyButton({ value, label, copiedKey, failedKey }: CopyButtonProps) {
  const t = useT();
  const { showToast } = useToaster();
  const handleCopy = async (): Promise<void> => {
    const ok = await copyText(value);
    showToast({ message: t(ok ? copiedKey : failedKey), color: ok ? 'green' : 'red' });
  };

  return (
    <ActionIcon variant="subtle" size="sm" aria-label={label} title={label} onClick={() => void handleCopy()}>
      <CopyIcon />
    </ActionIcon>
  );
}

function DetailRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Group gap="xs" align="flex-start" wrap="wrap">
      <Text size="sm" c="dimmed" miw={130}>
        {label}
      </Text>
      <Group gap={4} align="center" wrap="wrap">
        {children}
      </Group>
    </Group>
  );
}

function progressPercent(progress: number | null): number | null {
  if (progress === null || !Number.isFinite(progress)) return null;
  return Math.min(100, Math.max(0, Math.round(progress)));
}

export function InstanceOverview({ instance }: { instance: InstanceDetail }) {
  const { language, t } = useI18n();
  const unhealthy = instance.flags.includes('unhealthy');
  const portsText =
    instance.ports.length === 0
      ? t('instance.noPorts')
      : instance.ports.map((port) => `${port.host}/${port.protocol}`).join(', ');
  const activeJob = instance.activeJob;
  const activeProgress = activeJob === null ? null : progressPercent(activeJob.progress);
  const activeJobLinkProps = useLinkProps({
    to: '/jobs',
    search: activeJob === null ? {} : { job: activeJob.id },
  });

  return (
    <Stack gap="md">
      {instance.state === 'faulted' && instance.faultedReason !== null ? (
        <Alert color="red" role="alert">
          {t('faulted.alert', { reason: faultedReasonText(t, instance.faultedReason) })}
        </Alert>
      ) : null}
      <ImageUpdate instance={instance} />
      {unhealthy ? (
        <Alert color="yellow" p="xs" role="status">
          {t('instance.unhealthy')}
        </Alert>
      ) : null}

      <Card withBorder padding="md">
        <Stack gap="xs">
          <DetailRow label={t('instance.game')}>
            <Text size="sm">{instance.adapterName}</Text>
          </DetailRow>
          <DetailRow label={t('instance.image')}>
            <Text size="sm" ff="monospace">
              {instance.image}
            </Text>
          </DetailRow>
          <DetailRow label={t('instance.buildId')}>
            <Text size="sm" ff="monospace">
              {instance.buildId ?? EMPTY_VALUE}
            </Text>
          </DetailRow>
          <DetailRow label={t('instance.installedAt')}>
            <Text size="sm">{formatTimestamp(instance.installedAt, language)}</Text>
          </DetailRow>
          <DetailRow label={t('instance.connectAddress')}>
            {instance.connectAddress === null ? (
              <Text size="sm" c="dimmed">
                {t('instance.noAddress')}
              </Text>
            ) : (
              <>
                <Text size="sm" ff="monospace">
                  {instance.connectAddress}
                </Text>
                <CopyButton
                  value={instance.connectAddress}
                  label={t('instance.copyAddress')}
                  copiedKey="instance.copied"
                  failedKey="instance.copyFailed"
                />
              </>
            )}
          </DetailRow>
          <DetailRow label={t('instance.ports')}>
            <Text size="sm">{portsText}</Text>
          </DetailRow>
          <DetailRow label={t('instance.memoryLimit')}>
            <Text size="sm">{instance.memoryLimit ?? EMPTY_VALUE}</Text>
          </DetailRow>
          {instance.autoStopAt === null ? null : (
            <Text size="sm" c="dimmed">
              {t('instance.autoStopAt', { time: formatTimestamp(instance.autoStopAt, language) })}
            </Text>
          )}
          <DetailRow label={t('instance.health')}>
            <Text size="sm" {...(unhealthy ? { c: 'red' } : {})}>
              {t(unhealthy ? 'instance.unhealthy' : 'instance.healthy')}
            </Text>
          </DetailRow>
          <DetailRow label={t('instance.crashCount')}>
            <Text size="sm">{instance.crash.count}</Text>
          </DetailRow>
          <DetailRow label={t('instance.nextRestart')}>
            <Text size="sm">{formatTimestamp(instance.crash.nextRestartAt, language)}</Text>
          </DetailRow>
        </Stack>
      </Card>

      {activeJob === null ? null : (
        <Card withBorder padding="md">
          <Stack gap="xs">
            <Group justify="space-between" align="center" wrap="wrap">
              <Text size="sm" c="dimmed">
                {t('instance.activeJob')}
              </Text>
              <Anchor {...activeJobLinkProps} size="sm">
                {t('instance.openJob')}
              </Anchor>
            </Group>
            <Text fw={600}>
              {activeProgress === null
                ? t(jobKindKey(activeJob.kind))
                : t('instance.jobProgress', {
                    kind: t(jobKindKey(activeJob.kind)),
                    progress: activeProgress,
                  })}
            </Text>
            <Progress value={activeProgress ?? 0} aria-label={t(jobKindKey(activeJob.kind))} />
          </Stack>
        </Card>
      )}
    </Stack>
  );
}
