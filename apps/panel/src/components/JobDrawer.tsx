import { Alert, Badge, Button, Drawer, Group, Loader, Modal, Progress, ScrollArea, Stack, Text } from '@mantine/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { JobDetailResponse } from '@gamewarden/contracts';
import { useEffect, useState } from 'react';

import { ApiError, client } from '../api/client.ts';
import { queryKeys } from '../api/queryKeys.ts';
import { errorText, useI18n } from '../i18n/index.ts';
import { jobKindKey } from '../lib/actions.ts';
import { EMPTY_VALUE, formatTimestamp } from '../lib/instance.ts';
import {
  canCancel,
  cancelNeedsConfirm,
  durationMs,
  formatDuration,
  jobErrorText,
  jobStateColor,
  jobStateKey,
  progressPercent,
} from '../lib/jobs.ts';
import { useToaster } from './Toaster.tsx';

export interface JobDrawerProps {
  jobId: string | null;
  instanceName?: string | null;
  onClose: () => void;
}

async function fetchJob(id: string): Promise<JobDetailResponse> {
  const { data } = await client.GET('/api/v1/jobs/{id}', { params: { path: { id } } });
  if (data === undefined) throw new ApiError('internal', 'Empty response from GET /jobs/{id}', undefined);
  return data;
}

export function JobDrawer({ jobId, instanceName = null, onClose }: JobDrawerProps) {
  const { language, t } = useI18n();
  const queryClient = useQueryClient();
  const { showToast } = useToaster();
  const [confirmOpen, setConfirmOpen] = useState(false);

  useEffect(() => {
    setConfirmOpen(false);
  }, [jobId]);

  const jobQuery = useQuery({
    queryKey: queryKeys.job(jobId ?? ''),
    queryFn: async () => {
      if (jobId === null) throw new ApiError('internal', 'No job id', undefined);
      return fetchJob(jobId);
    },
    enabled: jobId !== null,
  });

  const cancelMutation = useMutation({
    mutationFn: async (id: string) => {
      const { data } = await client.POST('/api/v1/jobs/{id}/cancel', { params: { path: { id } } });
      if (data === undefined) {
        throw new ApiError('internal', 'Empty response from POST /jobs/{id}/cancel', undefined);
      }
      return data;
    },
    gcTime: 0,
    onSuccess: (data) => {
      setConfirmOpen(false);
      showToast({ message: t('jobs.cancelRequested'), color: 'green' });
      void queryClient.invalidateQueries({ queryKey: queryKeys.jobs });
      void queryClient.invalidateQueries({ queryKey: queryKeys.job(data.job.id) });
    },
    onError: (error) => {
      setConfirmOpen(false);
      showToast({ title: t('jobs.cancelFailed'), message: errorText(t, error), color: 'red' });
    },
  });

  const detail = jobQuery.data;
  const job = detail?.job;
  const log = detail?.log ?? [];
  const errorMessage = jobQuery.error === null ? null : errorText(t, jobQuery.error);
  const progress = job === undefined ? null : progressPercent(job.progress);

  const handleCancel = () => {
    if (job === undefined || jobId === null) return;
    if (cancelNeedsConfirm(job)) {
      setConfirmOpen(true);
      return;
    }
    cancelMutation.mutate(jobId);
  };

  return (
    <>
      <Drawer
        opened={jobId !== null}
        onClose={onClose}
        position="right"
        size="lg"
        title={job === undefined ? t('jobs.drawerTitle') : `${t('jobs.drawerTitle')} · ${t(jobKindKey(job.kind))}`}
      >
        {jobId === null ? null : jobQuery.isPending && job === undefined ? (
          <Loader aria-label={t('common.loading')} role="status" />
        ) : job === undefined ? (
          errorMessage === null ? null : (
            <Alert color="red" role="alert">
              {errorMessage}
            </Alert>
          )
        ) : (
          <Stack gap="md">
            {errorMessage === null ? null : (
              <Alert color="red" role="alert">
                {errorMessage}
              </Alert>
            )}
            <Group gap="xs" wrap="wrap" align="center">
              <Text fw={600}>{t(jobKindKey(job.kind))}</Text>
              <Badge color={jobStateColor(job.state)} variant="light">
                {t(jobStateKey(job.state))}
              </Badge>
              <Text size="sm" c="dimmed">
                {instanceName ?? job.instanceId ?? EMPTY_VALUE}
              </Text>
            </Group>

            {job.error === null ? null : (
              <Alert color="red" title={t('jobs.errorTitle')} role="alert">
                {jobErrorText(t, job.error)}
              </Alert>
            )}

            <Stack gap={4}>
              <Text size="sm">
                <Text span c="dimmed">
                  {t('jobs.step')}:{' '}
                </Text>
                {job.step ?? EMPTY_VALUE}
              </Text>
              <Text size="sm">
                <Text span c="dimmed">
                  {t('jobs.started')}:{' '}
                </Text>
                {formatTimestamp(job.startedAt, language)}
              </Text>
              <Text size="sm">
                <Text span c="dimmed">
                  {t('jobs.duration')}:{' '}
                </Text>
                {formatDuration(durationMs(job, Date.now()), t)}
              </Text>
              <Text size="sm">
                <Text span c="dimmed">
                  {t('jobs.progress')}:{' '}
                </Text>
                {progress === null ? EMPTY_VALUE : `${progress}%`}
              </Text>
              {progress === null ? null : <Progress value={progress} aria-label={t('jobs.progress')} />}
            </Stack>

            {canCancel(job) ? (
              <Group>
                <Button
                  color="red"
                  variant="light"
                  loading={cancelMutation.isPending}
                  disabled={cancelMutation.isPending}
                  onClick={handleCancel}
                >
                  {t('jobs.cancel')}
                </Button>
              </Group>
            ) : null}

            <Stack gap={4}>
              <Text fw={600} size="sm">
                {t('jobs.drawerTitle')}
              </Text>
              <ScrollArea h="45vh" type="auto" offsetScrollbars>
                {log.length === 0 ? (
                  <Text size="sm" c="dimmed">
                    {t('jobs.noLog')}
                  </Text>
                ) : (
                  <Stack gap={2}>
                    {log.map((entry) => (
                      <Group key={entry.seq} gap={8} wrap="nowrap" align="flex-start">
                        <Text size="xs" c="dimmed" ff="monospace" style={{ whiteSpace: 'nowrap' }}>
                          {formatTimestamp(entry.at, language)}
                        </Text>
                        <Text size="xs" ff="monospace" style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
                          {entry.line}
                        </Text>
                      </Group>
                    ))}
                  </Stack>
                )}
              </ScrollArea>
            </Stack>
          </Stack>
        )}
      </Drawer>

      <Modal
        opened={confirmOpen}
        onClose={() => {
          if (!cancelMutation.isPending) setConfirmOpen(false);
        }}
        title={t('jobs.cancelConfirmTitle')}
        centered
      >
        <Stack gap="md">
          <Text size="sm">
            {job === undefined ? '' : t('jobs.cancelConfirmMessage', { kind: t(jobKindKey(job.kind)) })}
          </Text>
          <Group justify="flex-end" gap="sm">
            <Button variant="default" disabled={cancelMutation.isPending} onClick={() => setConfirmOpen(false)}>
              {t('jobs.cancelConfirmNo')}
            </Button>
            <Button
              color="red"
              loading={cancelMutation.isPending}
              onClick={() => {
                if (jobId !== null) cancelMutation.mutate(jobId);
              }}
            >
              {t('jobs.cancelConfirmYes')}
            </Button>
          </Group>
        </Stack>
      </Modal>
    </>
  );
}
