import {
  Alert,
  Badge,
  Button,
  Card,
  Fieldset,
  Group,
  Loader,
  PasswordInput,
  SimpleGrid,
  Stack,
  Switch,
  Text,
  TextInput,
} from '@mantine/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { createFileRoute, useNavigate } from '@tanstack/react-router';
import type { AdapterDetailResponse, AdapterListResponse, AdapterManifest } from '@gamewarden/contracts';
import { useMemo, useState, type FormEvent } from 'react';

import { ApiError, client } from '../../../api/client.ts';
import { queryKeys } from '../../../api/queryKeys.ts';
import type { paths } from '../../../api/schema.d.ts';
import { PageTitle } from '../../../components/PageTitle.tsx';
import { PortsField } from '../../../components/PortsField.tsx';
import { SettingsForm } from '../../../components/SettingsForm.tsx';
import { errorText, useI18n, useT, type TFunction, type TranslationKey } from '../../../i18n/index.ts';
import {
  formModel,
  initialSettingValues,
  issuesToFieldErrors,
  isValidSecret,
  manualSecrets,
  matchPortConflict,
  parseLeftoverResource,
  parsePortConflict,
  parsePortValue,
  publishedPorts,
  toPortRequestValues,
  toRequestValues,
  validateInstanceName,
  validateSettingValues,
  type FieldErrors,
  type FieldIssue,
  type FormValues,
  type InstanceNameProblem,
  type PortValues,
} from '../../../lib/settings-form.ts';

async function fetchAdapters(): Promise<AdapterListResponse> {
  const { data } = await client.GET('/api/v1/adapters');
  if (data === undefined) throw new ApiError('internal', 'Empty response from GET /adapters', undefined);
  return data;
}

async function fetchAdapter(id: string): Promise<AdapterDetailResponse> {
  const { data } = await client.GET('/api/v1/adapters/{id}', { params: { path: { id } } });
  if (data === undefined) throw new ApiError('internal', 'Empty response from GET /adapters/{id}', undefined);
  return data;
}

type CreateInstanceBody = paths['/api/v1/instances']['post']['requestBody']['content']['application/json'];

async function createInstance(body: CreateInstanceBody) {
  const { data } = await client.POST('/api/v1/instances', { body });
  if (data === undefined) throw new ApiError('internal', 'Empty response from POST /instances', undefined);
  return data;
}

function nameProblemKey(problem: InstanceNameProblem): TranslationKey {
  switch (problem) {
    case 'required':
      return 'create.nameRequired';
    case 'pattern':
      return 'create.nameInvalid';
    case 'reserved':
      return 'create.nameReserved';
  }
}

function nameErrorMessage(t: TFunction, name: string): string | undefined {
  if (name.length === 0) return undefined;
  const problem = validateInstanceName(name);
  return problem === null ? undefined : t(nameProblemKey(problem));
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

function inputIdFor(path: string): string | undefined {
  if (path === 'name') return 'instance-name';
  if (path.startsWith('settings.')) return `setting-${path.slice('settings.'.length)}`;
  if (path.startsWith('secrets.')) return `secret-${path.slice('secrets.'.length)}`;
  if (path.startsWith('ports.')) return `port-${path.slice('ports.'.length)}`;
  return undefined;
}

function AdapterPicker({ onPick }: { onPick: (id: string) => void }) {
  const t = useT();
  const { data, error, isPending } = useQuery({ queryKey: queryKeys.adapters, queryFn: fetchAdapters });
  const validAdapters = data?.adapters.filter((adapter) => adapter.valid) ?? [];

  return (
    <Stack gap="md">
      {error === null ? null : (
        <Alert color="red" role="alert">
          {errorText(t, error)}
        </Alert>
      )}
      {isPending ? <Loader aria-label={t('common.loading')} role="status" /> : null}
      {data !== undefined && validAdapters.length === 0 ? (
        <Alert color="yellow" role="status">
          {t('create.noAdapters')}
        </Alert>
      ) : null}
      {validAdapters.length > 0 ? (
        <Stack gap="sm">
          <Text>{t('create.pickAdapter')}</Text>
          <SimpleGrid cols={{ base: 1, sm: 2, lg: 3 }} spacing="md">
            {validAdapters.map((adapter) => {
              const level = adapter.supportLevel ?? '—';
              return (
                <Card key={adapter.id} withBorder padding="md" radius="md">
                  <Stack gap="sm">
                    <Group justify="space-between" align="center" wrap="wrap">
                      <Text fw={700}>{adapter.name}</Text>
                      <Badge variant="light">{t('create.supportLevel', { level })}</Badge>
                    </Group>
                    <Button size="sm" onClick={() => onPick(adapter.id)}>
                      {t('create.useAdapter', { name: adapter.name })}
                    </Button>
                  </Stack>
                </Card>
              );
            })}
          </SimpleGrid>
        </Stack>
      ) : null}
    </Stack>
  );
}

function AdapterFormLoader({ adapterId, onBack }: { adapterId: string; onBack: () => void }) {
  const t = useT();
  const { data, error, isPending } = useQuery({
    queryKey: queryKeys.adapter(adapterId),
    queryFn: () => fetchAdapter(adapterId),
  });

  return (
    <Stack gap="md">
      <Group justify="space-between" align="center" wrap="wrap">
        <PageTitle titleKey="page.instanceNew" />
        <Button variant="default" size="sm" onClick={onBack}>
          {t('create.changeAdapter')}
        </Button>
      </Group>
      {error === null ? null : (
        <Alert color="red" role="alert">
          {errorText(t, error)}
        </Alert>
      )}
      {isPending ? <Loader aria-label={t('common.loading')} role="status" /> : null}
      {data !== undefined &&
        (data.adapter.manifest === null ? (
          <Alert color="red" role="alert">
            {t('error.adapter-missing')}
          </Alert>
        ) : (
          <CreateInstanceForm key={adapterId} adapter={data.adapter.manifest} />
        ))}
    </Stack>
  );
}

function CreateInstanceForm({ adapter }: { adapter: AdapterManifest }) {
  const { language, t } = useI18n();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const fields = useMemo(() => formModel(adapter, language), [adapter, language]);
  const ports = useMemo(() => publishedPorts(adapter), [adapter]);
  const secrets = useMemo(() => manualSecrets(adapter), [adapter]);
  const [name, setName] = useState('');
  const [settingValues, setSettingValues] = useState<FormValues>(() => initialSettingValues(fields));
  const [portValues, setPortValues] = useState<PortValues>({});
  const [secretValues, setSecretValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(secrets.map((secret) => [secret.key, ''])),
  );
  const [startAfterInstall, setStartAfterInstall] = useState(true);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);

  const focusOrder = [
    'name',
    ...fields.map((field) => `settings.${field.key}`),
    ...secrets.map((secret) => `secrets.${secret.key}`),
    ...ports.map((port) => `ports.${port.name}`),
  ];

  function focusPath(path: string): boolean {
    const id = inputIdFor(path);
    if (id === undefined) return false;
    const element = document.getElementById(id);
    if (element === null) return false;
    element.focus();
    return true;
  }

  function focusFirstError(errors: FieldErrors): boolean {
    for (const path of focusOrder) {
      if (errors[path] !== undefined && focusPath(path)) return true;
    }
    for (const path of Object.keys(errors)) {
      if (focusPath(path)) return true;
    }
    return false;
  }

  function clearError(path: string): void {
    setFormError(null);
    setFieldErrors((current) => {
      if (current[path] === undefined) return current;
      const next = { ...current };
      delete next[path];
      return next;
    });
  }

  const knownPaths = [
    'name',
    ...fields.map((field) => `settings.${field.key}`),
    ...secrets.map((secret) => `secrets.${secret.key}`),
    ...ports.map((port) => `ports.${port.name}`),
  ];

  function validate(): FieldErrors {
    const errors: FieldErrors = { ...validateSettingValues(fields, settingValues, t) };
    const nameProblem = validateInstanceName(name);
    if (nameProblem !== null) errors.name = t(nameProblemKey(nameProblem));
    for (const secret of secrets) {
      if (!isValidSecret(secretValues[secret.key] ?? '')) {
        errors[`secrets.${secret.key}`] = t('create.secretHint');
      }
    }
    for (const port of ports) {
      const value = portValues[port.name];
      if (value === undefined || value === null || value === '') continue;
      if (parsePortValue(value) === undefined) errors[`ports.${port.name}`] = t('create.portInvalid');
    }
    return errors;
  }

  function handleServerError(error: unknown): void {
    if (error instanceof ApiError && error.code === 'name-taken') {
      const leftover = parseLeftoverResource(error.details);
      setFieldErrors({
        name:
          leftover === undefined
            ? errorText(t, error)
            : t('create.nameTakenResource', {
                kind: leftover.kind,
                resource: leftover.resource,
                command: leftover.kind === 'volume' ? 'volume rm' : 'rm',
              }),
      });
      setFormError(null);
      focusPath('name');
      return;
    }
    if (error instanceof ApiError && error.code === 'port-conflict') {
      const conflict = parsePortConflict(error.details);
      if (conflict !== undefined) {
        const message = t('create.portConflict', {
          port: conflict.port,
          protocol: conflict.protocol,
          holder: conflict.holder,
        });
        const match = matchPortConflict(adapter, portValues, error.details);
        if (match !== undefined) {
          setFieldErrors({ [match.key]: message });
          setFormError(null);
          focusPath(match.key);
          return;
        }
        setFormError(message);
        return;
      }
    }
    if (error instanceof ApiError && error.code === 'invalid') {
      const issues = issuesFromDetails(error.details);
      if (issues.length > 0) {
        const mapped = issuesToFieldErrors(issues, knownPaths);
        setFieldErrors(mapped.fields);
        if (Object.keys(mapped.fields).length > 0) focusFirstError(mapped.fields);
        setFormError(mapped.form.length > 0 ? mapped.form.join(' ') : null);
        return;
      }
    }
    setFormError(errorText(t, error));
  }

  const mutation = useMutation({
    mutationFn: createInstance,
    gcTime: 0,
    onSuccess: async (response) => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.instances });
      await navigate({ to: '/instances/$id', params: { id: response.instance.id } });
    },
    onError: handleServerError,
  });

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setFormError(null);
    const errors = validate();
    const converted = toRequestValues(fields, settingValues);
    for (const key of converted.invalid) {
      if (errors[`settings.${key}`] === undefined) errors[`settings.${key}`] = t('create.numberInvalid');
    }
    setFieldErrors(errors);
    if (Object.keys(errors).length > 0) {
      focusFirstError(errors);
      return;
    }
    const typedPorts = toPortRequestValues(portValues);
    const secretPayload: Record<string, string> = {};
    for (const secret of secrets) {
      const value = secretValues[secret.key] ?? '';
      if (value !== '') secretPayload[secret.key] = value;
    }
    const body: CreateInstanceBody = {
      name,
      adapterId: adapter.id,
      settings: converted.settings,
      startAfterInstall,
      ...(Object.keys(typedPorts).length > 0 ? { ports: typedPorts } : {}),
      ...(Object.keys(secretPayload).length > 0 ? { secrets: secretPayload } : {}),
    };
    mutation.mutate(body);
  };

  const nameError = fieldErrors.name ?? nameErrorMessage(t, name);

  return (
    <form onSubmit={handleSubmit} noValidate>
      <Stack gap="md" mt="md">
        {formError === null ? null : (
          <Alert color="red" role="alert">
            {formError}
          </Alert>
        )}
        <TextInput
          id="instance-name"
          label={t('create.name')}
          description={t('create.nameHint')}
          error={nameError}
          value={name}
          autoComplete="off"
          spellCheck={false}
          disabled={mutation.isPending}
          onChange={(event) => {
            setName(event.currentTarget.value);
            clearError('name');
          }}
        />
        {fields.length > 0 ? (
          <Fieldset legend={t('create.settings')}>
            <SettingsForm
              fields={fields}
              values={settingValues}
              errors={fieldErrors}
              disabled={mutation.isPending}
              onChange={(key, value) => {
                setSettingValues((current) => ({ ...current, [key]: value }));
                clearError(`settings.${key}`);
              }}
            />
          </Fieldset>
        ) : null}
        {secrets.length > 0 ? (
          <Fieldset legend={t('create.secrets')}>
            <Stack gap="sm">
              {secrets.map((secret) => {
                const error = fieldErrors[`secrets.${secret.key}`];
                return (
                  <PasswordInput
                    key={secret.key}
                    id={`secret-${secret.key}`}
                    label={secret.key}
                    description={error === undefined ? t('create.secretHint') : undefined}
                    error={error}
                    // Mantine 9.9 PasswordInput sets data-invalid but not aria-invalid on its inner input.
                    aria-invalid={error !== undefined || undefined}
                    value={secretValues[secret.key] ?? ''}
                    autoComplete="new-password"
                    disabled={mutation.isPending}
                    onChange={(event) => {
                      const value = event.currentTarget.value;
                      setSecretValues((current) => ({ ...current, [secret.key]: value }));
                      clearError(`secrets.${secret.key}`);
                    }}
                  />
                );
              })}
            </Stack>
          </Fieldset>
        ) : null}
        {ports.length > 0 ? (
          <Fieldset legend={t('create.ports')}>
            <PortsField
              ports={ports}
              values={portValues}
              errors={fieldErrors}
              disabled={mutation.isPending}
              onChange={(portName, value) => {
                setPortValues((current) => ({ ...current, [portName]: value }));
                clearError(`ports.${portName}`);
              }}
            />
          </Fieldset>
        ) : null}
        <Switch
          label={t('create.startAfterInstall')}
          checked={startAfterInstall}
          disabled={mutation.isPending}
          onChange={(event) => setStartAfterInstall(event.currentTarget.checked)}
        />
        <Button type="submit" loading={mutation.isPending}>
          {t('create.submit')}
        </Button>
      </Stack>
    </form>
  );
}

function NewInstancePage() {
  const [adapterId, setAdapterId] = useState<string | null>(null);

  if (adapterId === null) {
    return (
      <Stack gap="md">
        <PageTitle titleKey="page.instanceNew" />
        <AdapterPicker onPick={setAdapterId} />
      </Stack>
    );
  }
  return <AdapterFormLoader adapterId={adapterId} onBack={() => setAdapterId(null)} />;
}

export const Route = createFileRoute('/_app/instances/new')({ component: NewInstancePage });
