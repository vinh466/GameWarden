import { Alert, Badge, Card, Group, Loader, Progress, Select, Stack, Text } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { Link, createFileRoute, useNavigate } from '@tanstack/react-router';
import type { InstanceListResponse, JobListResponse, JobSummary } from '@gamewarden/contracts';
import { useMemo, useState } from 'react';

import { ApiError, client } from '../../api/client.ts';
import { queryKeys } from '../../api/queryKeys.ts';
import { JobDrawer } from '../../components/JobDrawer.tsx';
import { PageTitle } from '../../components/PageTitle.tsx';
import { errorText, useI18n } from '../../i18n/index.ts';
import { jobKindKey } from '../../lib/actions.ts';
import { EMPTY_VALUE, formatTimestamp } from '../../lib/instance.ts';
import {
  durationMs,
  formatDuration,
  jobStateColor,
  jobStateKey,
  progressPercent,
  type JobState,
} from '../../lib/jobs.ts';

interface JobsSearch {
  job?: string;
}

interface JobQueryFilters {
  instanceId: string | null;
  state: JobState | null;
}

const JOB_STATES: readonly JobState[] = ['queued', 'running', 'succeeded', 'failed', 'cancelled'];

async function fetchJobs(filters: JobQueryFilters): Promise<JobListResponse> {
  const query: { instanceId?: string; state?: JobState } = {};
  if (filters.instanceId !== null) query.instanceId = filters.instanceId;
  if (filters.state !== null) query.state = filters.state;
  const { data } = await client.GET('/api/v1/jobs', { query });
  if (data === undefined) throw new ApiError('internal', 'Empty response from GET /jobs', undefined);
  return data;
}

async function fetchInstances(): Promise<InstanceListResponse> {
  const { data } = await client.GET('/api/v1/instances');
  if (data === undefined) throw new ApiError('internal', 'Empty response from GET /instances', undefined);
  return data;
}

function JobsPage() {
  const { language, t } = useI18n();
  const navigate = useNavigate();
  const { job: openJobId } = Route.useSearch();
  const [stateFilter, setStateFilter] = useState<JobState | 'all'>('all');
  const [instanceFilter, setInstanceFilter] = useState('all');

  const instancesQuery = useQuery({ queryKey: queryKeys.instances, queryFn: fetchInstances });
  const instances = instancesQuery.data?.instances ?? [];
  const instanceNames = useMemo(() => new Map(instances.map((instance) => [instance.id, instance.name])), [instances]);

  const filters: JobQueryFilters = {
    instanceId: instanceFilter === 'all' ? null : instanceFilter,
    state: stateFilter === 'all' ? null : stateFilter,
  };
  const jobsQuery = useQuery({
    queryKey: [...queryKeys.jobs, filters],
    queryFn: () => fetchJobs(filters),
  });

  const jobs = jobsQuery.data?.jobs ?? [];
  const errorMessage = jobsQuery.error === null ? null : errorText(t, jobsQuery.error);
  const stateOptions = [
    { value: 'all', label: t('jobs.filterAllStates') },
    ...JOB_STATES.map((state) => ({ value: state, label: t(jobStateKey(state)) })),
  ];
  const instanceOptions = [
    { value: 'all', label: t('jobs.filterAllInstances') },
    ...instances.map((instance) => ({ value: instance.id, label: instance.name })),
  ];

  const openJob = openJobId === undefined ? undefined : jobs.find((job) => job.id === openJobId);
  const openInstanceName =
    openJob === undefined || openJob.instanceId === null ? null : (instanceNames.get(openJob.instanceId) ?? null);
  const now = Date.now();

  const closeDrawer = () => {
    void navigate({ to: '/jobs', search: {} });
  };

  return (
    <Stack gap="md">
      <PageTitle titleKey="page.jobs" />

      <Group gap="sm" align="flex-end" wrap="wrap">
        <Select
          label={t('jobs.filterState')}
          data={stateOptions}
          value={stateFilter}
          allowDeselect={false}
          w={{ base: '100%', sm: 180 }}
          onChange={(value) => {
            if (value !== null) setStateFilter(value as JobState | 'all');
          }}
        />
        <Select
          label={t('jobs.filterInstance')}
          data={instanceOptions}
          value={instanceFilter}
          allowDeselect={false}
          w={{ base: '100%', sm: 220 }}
          onChange={(value) => {
            if (value !== null) setInstanceFilter(value);
          }}
        />
      </Group>

      {errorMessage === null ? null : (
        <Alert color="red" role="alert">
          {errorMessage}
        </Alert>
      )}
      {jobsQuery.isPending ? <Loader aria-label={t('common.loading')} role="status" /> : null}
      {jobsQuery.data !== undefined && jobs.length === 0 ? <Text c="dimmed">{t('jobs.empty')}</Text> : null}

      {jobs.length > 0 ? (
        <Stack gap="sm">
          {jobs.map((job: JobSummary) => {
            const progress = progressPercent(job.progress);
            const instanceLabel =
              job.instanceId === null ? EMPTY_VALUE : (instanceNames.get(job.instanceId) ?? job.instanceId);
            return (
              <Card key={job.id} withBorder padding="sm">
                <Stack gap="xs">
                  <Group justify="space-between" align="flex-start" wrap="wrap" gap="xs">
                    <Stack gap={2}>
                      <Text fw={600}>{t(jobKindKey(job.kind))}</Text>
                      <Text size="sm" c="dimmed">
                        {instanceLabel}
                      </Text>
                    </Stack>
                    <Group gap="xs" wrap="wrap" align="center">
                      <Badge color={jobStateColor(job.state)} variant="light">
                        {t(jobStateKey(job.state))}
                      </Badge>
                      <Link to="/jobs" search={{ job: job.id }}>
                        {t('jobs.open')}
                      </Link>
                    </Group>
                  </Group>
                  <Group gap="md" wrap="wrap">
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
                      {formatDuration(durationMs(job, now), t)}
                    </Text>
                    <Text size="sm">
                      <Text span c="dimmed">
                        {t('jobs.progress')}:{' '}
                      </Text>
                      {progress === null ? EMPTY_VALUE : `${progress}%`}
                    </Text>
                  </Group>
                  {progress === null ? null : <Progress value={progress} aria-label={t('jobs.progress')} />}
                </Stack>
              </Card>
            );
          })}
        </Stack>
      ) : null}

      <JobDrawer jobId={openJobId ?? null} instanceName={openInstanceName} onClose={closeDrawer} />
    </Stack>
  );
}

export const Route = createFileRoute('/_app/jobs')({
  validateSearch: (search: Record<string, unknown>): JobsSearch => {
    const job = typeof search.job === 'string' ? search.job.trim() : '';
    return job.length > 0 ? { job } : {};
  },
  component: JobsPage,
});
