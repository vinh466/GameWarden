import { Alert, Button, Group, Loader, Stack, Tabs, Text, Title } from '@mantine/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, createFileRoute } from '@tanstack/react-router';
import type {
  AdapterDetailResponse,
  AdapterManifest,
  InstanceDetail,
  InstanceDetailResponse,
} from '@gamewarden/contracts';
import { useEffect, useMemo, useState, type FormEvent } from 'react';

import { ApiError, client } from '../../../api/client.ts';
import { queryKeys } from '../../../api/queryKeys.ts';
import { Console } from '../../../components/Console.tsx';
import { DeleteInstance } from '../../../components/DeleteInstance.tsx';
import { InstanceActions } from '../../../components/InstanceActions.tsx';
import { InstanceOverview } from '../../../components/InstanceOverview.tsx';
import { SchedulesPanel } from '../../../components/SchedulesPanel.tsx';
import { SecretsPanel } from '../../../components/SecretsPanel.tsx';
import { SettingsForm } from '../../../components/SettingsForm.tsx';
import { StateBadge } from '../../../components/StateBadge.tsx';
import { useToaster } from '../../../components/Toaster.tsx';
import { errorText, useI18n, useT } from '../../../i18n/index.ts';
import { actionErrorText, actionReasonText, availableActions, isExclusiveJob } from '../../../lib/actions.ts';
import { changedSettings, formValuesFromSettings } from '../../../lib/instance-settings.ts';
import {
  formModel,
  issuesToFieldErrors,
  validateSettingValues,
  type FieldErrors,
  type FieldIssue,
  type FieldValue,
  type FormField,
  type FormValue,
  type FormValues,
} from '../../../lib/settings-form.ts';

async function fetchInstance(id: string): Promise<InstanceDetailResponse> {
  const { data } = await client.GET('/api/v1/instances/{id}', { params: { path: { id } } });
  if (data === undefined) throw new ApiError('internal', 'Empty response from GET /instances/{id}', undefined);
  return data;
}

async function fetchAdapter(id: string): Promise<AdapterDetailResponse> {
  const { data } = await client.GET('/api/v1/adapters/{id}', { params: { path: { id } } });
  if (data === undefined) throw new ApiError('internal', 'Empty response from GET /adapters/{id}', undefined);
  return data;
}

function issuesFromDetails(details: unknown): FieldIssue[] {
  if (typeof details !== 'object' || details === null) return [];
  const raw = (details as { issues?: unknown }).issues;
  if (!Array.isArray(raw)) return [];
  const issues: FieldIssue[] = [];
  for (const entry of raw) {
    if (typeof entry !== 'object' || entry === null) continue;
    const record = entry as { path?: unknown; message?: unknown };
    if (typeof record.path === 'string' && typeof record.message === 'string') {
      issues.push({ path: record.path, message: record.message });
    }
  }
  return issues;
}

function focusFirstSettingError(errors: FieldErrors, fields: readonly FormField[]): void {
  if (typeof document === 'undefined') return;
  for (const field of fields) {
    if (errors[`settings.${field.key}`] === undefined) continue;
    const element = document.getElementById(`setting-${field.key}`);
    if (element !== null) {
      element.focus();
      return;
    }
  }
}

function DeletedState() {
  const t = useT();
  return (
    <Stack gap="md" align="flex-start">
      <Title order={1}>{t('instance.deleted')}</Title>
      <Text c="dimmed">{t('instance.deletedHint')}</Text>
      <Button component={Link} to="/">
        {t('instance.backDashboard')}
      </Button>
    </Stack>
  );
}

function SettingsEditor({ instance, manifest }: { instance: InstanceDetail; manifest: AdapterManifest }) {
  const { language, t } = useI18n();
  const queryClient = useQueryClient();
  const { showToast } = useToaster();
  const fields = useMemo(() => formModel(manifest, language), [manifest, language]);
  const [values, setValues] = useState<FormValues>(() => formValuesFromSettings(fields, instance.settings));
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    setValues(formValuesFromSettings(fields, instance.settings));
    setFieldErrors({});
    setFormError(null);
  }, [fields, instance.settings]);

  const diff = changedSettings(fields, values, instance.settings);
  const dirty = Object.keys(diff.changed).length > 0;
  const busy = instance.activeJob !== null && isExclusiveJob(instance.activeJob.kind);
  const busyReason = busy ? actionReasonText(t, availableActions(instance).start, instance) : undefined;
  const restartAvailability = availableActions(instance).restart;
  const restartReason = actionReasonText(t, restartAvailability, instance);
  const running = instance.state === 'running' || instance.state === 'starting';

  const handleSaveError = (error: unknown) => {
    if (error instanceof ApiError && error.code === 'invalid') {
      const issues = issuesFromDetails(error.details);
      if (issues.length > 0) {
        const mapped = issuesToFieldErrors(
          issues,
          fields.map((field) => `settings.${field.key}`),
        );
        setFieldErrors(mapped.fields);
        focusFirstSettingError(mapped.fields, fields);
        setFormError(mapped.form.length > 0 ? mapped.form.join(' ') : null);
        return;
      }
    }
    setFormError(null);
    showToast({ title: t('settings.failed'), message: actionErrorText(t, error, instance), color: 'red' });
  };

  const saveMutation = useMutation({
    mutationFn: async (settings: Record<string, FormValue>) => {
      const { data } = await client.PATCH('/api/v1/instances/{id}', {
        params: { path: { id: instance.id } },
        body: { settings },
      });
      if (data === undefined) throw new ApiError('internal', 'Empty response from PATCH /instances/{id}', undefined);
      return data;
    },
    gcTime: 0,
    onSuccess: () => {
      setFieldErrors({});
      setFormError(null);
      showToast({ message: t('settings.saved'), color: 'green' });
      void queryClient.invalidateQueries({ queryKey: queryKeys.instance(instance.id) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.instances });
    },
    onError: handleSaveError,
  });

  const restartMutation = useMutation({
    mutationFn: async () => {
      await client.POST('/api/v1/instances/{id}/actions/{action}', {
        params: { path: { id: instance.id, action: 'restart' } },
      });
    },
    gcTime: 0,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.instance(instance.id) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.instances });
    },
    onError: (error) => {
      showToast({ title: t('settings.restartFailed'), message: actionErrorText(t, error, instance), color: 'red' });
    },
  });

  const handleChange = (key: string, value: FieldValue) => {
    setValues((current) => ({ ...current, [key]: value }));
    setFormError(null);
    setFieldErrors((current) => {
      const path = `settings.${key}`;
      if (current[path] === undefined) return current;
      const next = { ...current };
      delete next[path];
      return next;
    });
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setFormError(null);
    const errors = validateSettingValues(fields, values, t);
    const currentDiff = changedSettings(fields, values, instance.settings);
    for (const key of currentDiff.invalid) {
      if (errors[`settings.${key}`] === undefined) errors[`settings.${key}`] = t('create.numberInvalid');
    }
    setFieldErrors(errors);
    if (Object.keys(errors).length > 0) {
      focusFirstSettingError(errors, fields);
      return;
    }
    if (Object.keys(currentDiff.changed).length === 0) return;
    saveMutation.mutate(currentDiff.changed);
  };

  return (
    <form onSubmit={handleSubmit} noValidate>
      <Stack gap="md">
        {formError === null ? null : (
          <Alert color="red" role="alert">
            {formError}
          </Alert>
        )}
        {fields.length === 0 ? (
          <Text c="dimmed" size="sm">
            {t('settings.none')}
          </Text>
        ) : (
          <SettingsForm
            fields={fields}
            values={values}
            errors={fieldErrors}
            disabled={saveMutation.isPending || busy}
            onChange={handleChange}
          />
        )}
        <Group gap="sm" align="center" wrap="wrap">
          <Button
            type="submit"
            disabled={!dirty || busy || saveMutation.isPending}
            loading={saveMutation.isPending}
            title={busyReason}
          >
            {t('settings.save')}
          </Button>
          <Text size="sm" c="dimmed">
            {t('settings.appliedNextStart')}
          </Text>
          {running ? (
            <Button
              variant="default"
              size="compact-sm"
              disabled={!restartAvailability.enabled || restartMutation.isPending}
              loading={restartMutation.isPending}
              title={restartReason}
              onClick={() => restartMutation.mutate()}
            >
              {t('settings.restart')}
            </Button>
          ) : null}
        </Group>
        {busyReason === undefined ? null : (
          <Text size="xs" c="dimmed" role="status">
            {busyReason}
          </Text>
        )}
      </Stack>
    </form>
  );
}

function InstanceSettings({ instance }: { instance: InstanceDetail }) {
  const t = useT();
  const adapterQuery = useQuery({
    queryKey: queryKeys.adapter(instance.adapterId),
    queryFn: () => fetchAdapter(instance.adapterId),
  });

  const errorMessage = adapterQuery.error === null ? null : errorText(t, adapterQuery.error);
  const notFound = adapterQuery.error instanceof ApiError && adapterQuery.error.code === 'not-found';

  if (adapterQuery.data === undefined) {
    if (notFound) {
      return (
        <Alert color="yellow" role="alert">
          {t('settings.adapterMissing')}
        </Alert>
      );
    }
    if (errorMessage !== null) {
      return (
        <Alert color="red" role="alert">
          {errorMessage}
        </Alert>
      );
    }
    return <Loader aria-label={t('common.loading')} role="status" />;
  }

  const manifest = adapterQuery.data.adapter.manifest;
  if (notFound || manifest === null) {
    return (
      <Stack gap="md">
        {errorMessage !== null && !notFound ? (
          <Alert color="red" role="alert">
            {errorMessage}
          </Alert>
        ) : null}
        <Alert color="yellow" role="alert">
          {t('settings.adapterMissing')}
        </Alert>
      </Stack>
    );
  }

  return (
    <Stack gap="md">
      {errorMessage === null ? null : (
        <Alert key="adapter-error" color="red" role="alert">
          {errorMessage}
        </Alert>
      )}
      <SettingsEditor key={`${instance.id}:${instance.adapterId}`} instance={instance} manifest={manifest} />
    </Stack>
  );
}

function InstancePage() {
  const t = useT();
  const { id } = Route.useParams();
  const queryClient = useQueryClient();
  const [removed, setRemoved] = useState(false);

  useEffect(() => {
    setRemoved(false);
    const instanceQueryHash = JSON.stringify(queryKeys.instance(id));
    return queryClient.getQueryCache().subscribe((event) => {
      if (event.type !== 'removed') return;
      if (event.query.queryHash === instanceQueryHash) setRemoved(true);
    });
  }, [queryClient, id]);

  const detailQuery = useQuery({
    queryKey: queryKeys.instance(id),
    queryFn: () => fetchInstance(id),
    enabled: !removed,
  });

  const notFound = detailQuery.error instanceof ApiError && detailQuery.error.code === 'not-found';
  if (removed || notFound) return <DeletedState />;

  const instance = detailQuery.data?.instance;
  if (instance === undefined) {
    if (detailQuery.error !== null) {
      return (
        <Alert color="red" role="alert">
          {errorText(t, detailQuery.error)}
        </Alert>
      );
    }
    return <Loader aria-label={t('common.loading')} role="status" />;
  }

  const backgroundError = detailQuery.error === null ? null : errorText(t, detailQuery.error);
  return (
    <Stack gap="md">
      {backgroundError === null ? null : (
        <Alert key="detail-error" color="red" role="alert">
          {backgroundError}
        </Alert>
      )}
      <Group key="header" justify="space-between" align="flex-start" wrap="wrap" gap="xs">
        <Stack gap={2}>
          <Title order={1}>{instance.name}</Title>
          <Text c="dimmed">{instance.adapterName}</Text>
        </Stack>
        <StateBadge state={instance.state} />
      </Group>

      <InstanceActions key="actions" instance={instance} />

      <Tabs key="tabs" defaultValue="overview" keepMounted={false}>
        <Tabs.List>
          <Tabs.Tab value="overview">{t('instance.tabOverview')}</Tabs.Tab>
          <Tabs.Tab value="console">{t('console.tab')}</Tabs.Tab>
          <Tabs.Tab value="settings">{t('settings.tab')}</Tabs.Tab>
          <Tabs.Tab value="schedules">{t('schedules.tab')}</Tabs.Tab>
          <Tabs.Tab value="secrets">{t('secrets.tab')}</Tabs.Tab>
          <Tabs.Tab value="delete">{t('delete.tab')}</Tabs.Tab>
        </Tabs.List>
        <Tabs.Panel value="overview" pt="md">
          <InstanceOverview instance={instance} />
        </Tabs.Panel>
        <Tabs.Panel value="console" pt="md" keepMounted={false}>
          <Console instanceId={instance.id} state={instance.state} stdin={instance.console.stdin} />
        </Tabs.Panel>
        <Tabs.Panel value="settings" pt="md">
          <InstanceSettings instance={instance} />
        </Tabs.Panel>
        <Tabs.Panel value="schedules" pt="md">
          <SchedulesPanel instanceId={instance.id} adapterId={instance.adapterId} />
        </Tabs.Panel>
        <Tabs.Panel value="secrets" pt="md">
          <SecretsPanel instanceId={instance.id} secretKeys={instance.secretKeys} />
        </Tabs.Panel>
        <Tabs.Panel value="delete" pt="md">
          <DeleteInstance instanceId={instance.id} name={instance.name} />
        </Tabs.Panel>
      </Tabs>
    </Stack>
  );
}

export const Route = createFileRoute('/_app/instances/$id')({ component: InstancePage });
