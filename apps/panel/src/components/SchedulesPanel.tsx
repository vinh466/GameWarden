import { Alert, Button, Card, Group, Loader, NumberInput, Select, Stack, Switch, Text, TextInput } from '@mantine/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { AdapterDetailResponse, ScheduleListResponse, ScheduleView } from '@gamewarden/contracts';
import { useEffect, useMemo, useState, type FormEvent } from 'react';

import { ApiError, client } from '../api/client.ts';
import { queryKeys } from '../api/queryKeys.ts';
import { errorText, useI18n, useT } from '../i18n/index.ts';
import { formatTimestamp } from '../lib/instance.ts';
import { adapterAnnounces, adapterHasUpdateCheck, timeZoneOptions } from '../lib/schedules.ts';
import { useToaster } from './Toaster.tsx';

async function fetchSchedules(instanceId: string): Promise<ScheduleListResponse> {
  const { data } = await client.GET('/api/v1/instances/{id}/schedules', {
    params: { path: { id: instanceId } },
  });
  if (data === undefined) throw new ApiError('internal', 'Empty response from GET /schedules', undefined);
  return data;
}

async function fetchAdapter(adapterId: string): Promise<AdapterDetailResponse> {
  const { data } = await client.GET('/api/v1/adapters/{id}', { params: { path: { id: adapterId } } });
  if (data === undefined) throw new ApiError('internal', 'Empty response from GET /adapters/{id}', undefined);
  return data;
}

function issuesFromDetails(details: unknown): Array<{ path: string; message: string }> {
  if (typeof details !== 'object' || details === null) return [];
  const raw = (details as { issues?: unknown }).issues;
  if (!Array.isArray(raw)) return [];
  const issues: Array<{ path: string; message: string }> = [];
  for (const entry of raw) {
    if (typeof entry !== 'object' || entry === null) continue;
    const record = entry as { path?: unknown; message?: unknown };
    if (typeof record.path === 'string' && typeof record.message === 'string') {
      issues.push({ path: record.path, message: record.message });
    }
  }
  return issues;
}

function focusField(id: string): void {
  if (typeof document === 'undefined') return;
  document.getElementById(id)?.focus();
}

function SaveRow({ kind, pending, dirty }: { kind: string; pending: boolean; dirty: boolean }) {
  const t = useT();
  return (
    <Group justify="space-between" align="center" wrap="wrap" gap="xs">
      <Text size="xs" c="dimmed">
        {t('schedules.savedNote')}
      </Text>
      <Button
        size="compact-sm"
        type="submit"
        id={`schedule-${kind}-save`}
        disabled={pending || !dirty}
        loading={pending}
      >
        {t('schedules.save')}
      </Button>
    </Group>
  );
}

function RestartScheduleCard({
  instanceId,
  schedule,
  showNoAnnounce,
}: {
  instanceId: string;
  schedule: ScheduleView;
  showNoAnnounce: boolean;
}) {
  const { language, t } = useI18n();
  const queryClient = useQueryClient();
  const { showToast } = useToaster();
  const initialTimeOfDay = schedule.timeOfDay ?? '05:00';
  const [enabled, setEnabled] = useState(schedule.enabled);
  const [timeOfDay, setTimeOfDay] = useState(initialTimeOfDay);
  const [timeZone, setTimeZone] = useState(schedule.timeZone);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const zones = useMemo(() => timeZoneOptions(schedule.timeZone), [schedule.timeZone]);

  useEffect(() => {
    setEnabled(schedule.enabled);
    setTimeOfDay(schedule.timeOfDay ?? '05:00');
    setTimeZone(schedule.timeZone);
    setFieldErrors({});
  }, [schedule]);

  const dirty = enabled !== schedule.enabled || timeOfDay !== initialTimeOfDay || timeZone !== schedule.timeZone;

  const mutation = useMutation({
    mutationFn: async () => {
      const { data } = await client.PUT('/api/v1/instances/{id}/schedules/{kind}', {
        params: { path: { id: instanceId, kind: 'restart' } },
        body: { enabled, timeOfDay, timeZone },
      });
      if (data === undefined) throw new ApiError('internal', 'Empty response from PUT /schedules/restart', undefined);
      return data;
    },
    gcTime: 0,
    onSuccess: () => {
      setFieldErrors({});
      showToast({ message: t('schedules.saved'), color: 'green' });
      void queryClient.invalidateQueries({ queryKey: queryKeys.schedules(instanceId) });
    },
    onError: (error) => {
      if (error instanceof ApiError && error.code === 'invalid') {
        const issues = issuesFromDetails(error.details);
        const mapped: Record<string, string> = {};
        for (const issue of issues) mapped[issue.path] = issue.message;
        if (Object.keys(mapped).length > 0) {
          setFieldErrors(mapped);
          if (mapped.timeOfDay !== undefined) focusField('schedule-restart-timeOfDay');
          else if (mapped.timeZone !== undefined) focusField('schedule-restart-timeZone');
          return;
        }
      }
      showToast({ title: t('schedules.failed'), message: errorText(t, error), color: 'red' });
    },
  });

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!dirty || mutation.isPending) return;
    mutation.mutate();
  };

  return (
    <Card withBorder padding="md">
      <form onSubmit={handleSubmit} noValidate>
        <Stack gap="sm">
          <Text fw={600}>{t('schedules.restart.title')}</Text>
          <Switch
            id="schedule-restart-enabled"
            label={t('schedules.enabled')}
            checked={enabled}
            disabled={mutation.isPending}
            onChange={(event) => setEnabled(event.currentTarget.checked)}
          />
          {showNoAnnounce ? (
            <Alert color="yellow" p="xs" role="status">
              {t('schedules.noAnnounceNote')}
            </Alert>
          ) : null}
          <Group grow align="flex-start" wrap="wrap">
            <TextInput
              id="schedule-restart-timeOfDay"
              type="time"
              label={t('schedules.timeOfDay')}
              error={fieldErrors.timeOfDay}
              value={timeOfDay}
              disabled={mutation.isPending}
              onChange={(event) => {
                setTimeOfDay(event.currentTarget.value);
                setFieldErrors((current) => ({ ...current, timeOfDay: '' }));
              }}
            />
            <Select
              id="schedule-restart-timeZone"
              label={t('schedules.timeZone')}
              searchable
              data={zones}
              value={timeZone}
              error={fieldErrors.timeZone}
              disabled={mutation.isPending}
              onChange={(value) => {
                if (value !== null) setTimeZone(value);
                setFieldErrors((current) => ({ ...current, timeZone: '' }));
              }}
            />
          </Group>
          <Text size="sm" c="dimmed">
            {t('schedules.nextRun')}: {formatTimestamp(schedule.nextRunAt, language)}
          </Text>
          <SaveRow kind="restart" pending={mutation.isPending} dirty={dirty} />
        </Stack>
      </form>
    </Card>
  );
}

function UpdateCheckScheduleCard({ instanceId, schedule }: { instanceId: string; schedule: ScheduleView }) {
  const { language, t } = useI18n();
  const queryClient = useQueryClient();
  const { showToast } = useToaster();
  const initialInterval = schedule.intervalMinutes ?? 60;
  const [enabled, setEnabled] = useState(schedule.enabled);
  const [intervalMinutes, setIntervalMinutes] = useState<number | string>(initialInterval);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    setEnabled(schedule.enabled);
    setIntervalMinutes(schedule.intervalMinutes ?? 60);
    setFieldErrors({});
  }, [schedule]);

  const parsedInterval = typeof intervalMinutes === 'number' ? intervalMinutes : Number(intervalMinutes);
  const dirty = enabled !== schedule.enabled || parsedInterval !== (schedule.intervalMinutes ?? 60);

  const mutation = useMutation({
    mutationFn: async () => {
      const { data } = await client.PUT('/api/v1/instances/{id}/schedules/{kind}', {
        params: { path: { id: instanceId, kind: 'update-check' } },
        body: { enabled, intervalMinutes: parsedInterval },
      });
      if (data === undefined)
        throw new ApiError('internal', 'Empty response from PUT /schedules/update-check', undefined);
      return data;
    },
    gcTime: 0,
    onSuccess: () => {
      setFieldErrors({});
      showToast({ message: t('schedules.saved'), color: 'green' });
      void queryClient.invalidateQueries({ queryKey: queryKeys.schedules(instanceId) });
    },
    onError: (error) => {
      if (error instanceof ApiError && error.code === 'invalid') {
        const issues = issuesFromDetails(error.details);
        const mapped: Record<string, string> = {};
        for (const issue of issues) mapped[issue.path] = issue.message;
        if (Object.keys(mapped).length > 0) {
          setFieldErrors(mapped);
          if (mapped.intervalMinutes !== undefined) focusField('schedule-update-check-intervalMinutes');
          return;
        }
      }
      showToast({ title: t('schedules.failed'), message: errorText(t, error), color: 'red' });
    },
  });

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!dirty || mutation.isPending) return;
    mutation.mutate();
  };

  return (
    <Card withBorder padding="md">
      <form onSubmit={handleSubmit} noValidate>
        <Stack gap="sm">
          <Text fw={600}>{t('schedules.updateCheck.title')}</Text>
          <Switch
            id="schedule-update-check-enabled"
            label={t('schedules.enabled')}
            checked={enabled}
            disabled={mutation.isPending}
            onChange={(event) => setEnabled(event.currentTarget.checked)}
          />
          <NumberInput
            id="schedule-update-check-intervalMinutes"
            label={t('schedules.intervalMinutes')}
            min={15}
            max={1440}
            step={1}
            allowDecimal={false}
            clampBehavior="none"
            value={intervalMinutes}
            error={fieldErrors.intervalMinutes}
            disabled={mutation.isPending}
            onChange={(value) => {
              if (typeof value === 'bigint') return;
              setIntervalMinutes(value);
              setFieldErrors((current) => ({ ...current, intervalMinutes: '' }));
            }}
          />
          <Text size="sm" c="dimmed">
            {t('schedules.nextRun')}: {formatTimestamp(schedule.nextRunAt, language)}
          </Text>
          <SaveRow kind="update-check" pending={mutation.isPending} dirty={dirty} />
        </Stack>
      </form>
    </Card>
  );
}

export function SchedulesPanel({ instanceId, adapterId }: { instanceId: string; adapterId: string }) {
  const t = useT();
  const query = useQuery({
    queryKey: queryKeys.schedules(instanceId),
    queryFn: () => fetchSchedules(instanceId),
  });
  const adapterQuery = useQuery({
    queryKey: queryKeys.adapter(adapterId),
    queryFn: () => fetchAdapter(adapterId),
  });

  if (query.data === undefined || adapterQuery.isPending) {
    if (query.error !== null) {
      return (
        <Alert color="red" role="alert">
          {errorText(t, query.error)}
        </Alert>
      );
    }
    return <Loader aria-label={t('common.loading')} role="status" />;
  }

  const manifest = adapterQuery.data?.adapter.manifest ?? null;
  const restart = query.data.schedules.find((schedule) => schedule.kind === 'restart');
  const updateCheck = query.data.schedules.find((schedule) => schedule.kind === 'update-check');
  return (
    <Stack gap="md">
      {query.error === null ? null : (
        <Alert color="red" role="alert">
          {errorText(t, query.error)}
        </Alert>
      )}
      {adapterQuery.error === null ? null : (
        <Alert color="yellow" role="alert">
          {t('settings.adapterMissing')}
        </Alert>
      )}
      {restart === undefined ? null : (
        <RestartScheduleCard instanceId={instanceId} schedule={restart} showNoAnnounce={!adapterAnnounces(manifest)} />
      )}
      {updateCheck === undefined || !adapterHasUpdateCheck(manifest) ? null : (
        <UpdateCheckScheduleCard instanceId={instanceId} schedule={updateCheck} />
      )}
    </Stack>
  );
}
