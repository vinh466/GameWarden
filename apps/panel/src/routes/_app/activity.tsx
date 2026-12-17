import { Alert, Button, Group, Loader, Select, Stack, Text } from '@mantine/core';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { createFileRoute } from '@tanstack/react-router';
import type { InstanceListResponse } from '@gamewarden/contracts';
import { useMemo, useState } from 'react';

import { ApiError, client } from '../../api/client.ts';
import { queryKeys } from '../../api/queryKeys.ts';
import { ActivityList } from '../../components/ActivityList.tsx';
import { PageTitle } from '../../components/PageTitle.tsx';
import { errorText, useT } from '../../i18n/index.ts';

const PAGE_SIZE = 50;

interface ActivityQueryFilters {
  instanceId: string | null;
}

async function fetchInstances(): Promise<InstanceListResponse> {
  const { data } = await client.GET('/api/v1/instances');
  if (data === undefined) throw new ApiError('internal', 'Empty response from GET /instances', undefined);
  return data;
}

function ActivityPage() {
  const t = useT();
  const [instanceFilter, setInstanceFilter] = useState('all');
  const selectedInstanceId = instanceFilter === 'all' ? null : instanceFilter;
  const filters: ActivityQueryFilters = { instanceId: selectedInstanceId };

  const instancesQuery = useQuery({ queryKey: queryKeys.instances, queryFn: fetchInstances });
  const instances = instancesQuery.data?.instances ?? [];
  const instanceNames = useMemo(() => new Map(instances.map((instance) => [instance.id, instance.name])), [instances]);
  const instanceOptions = [
    { value: 'all', label: t('activity.filterAllInstances') },
    ...instances.map((instance) => ({ value: instance.id, label: instance.name })),
  ];

  const activityQuery = useInfiniteQuery({
    queryKey: [...queryKeys.activity, filters],
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ pageParam }) => {
      const query: { instanceId?: string; before?: string; limit: number } = { limit: PAGE_SIZE };
      if (selectedInstanceId !== null) query.instanceId = selectedInstanceId;
      if (pageParam !== undefined) query.before = pageParam;
      const { data } = await client.GET('/api/v1/activity', { query });
      if (data === undefined) throw new ApiError('internal', 'Empty response from GET /activity', undefined);
      return data;
    },
    getNextPageParam: (lastPage) => {
      const last = lastPage.activity.at(-1);
      if (lastPage.activity.length < PAGE_SIZE || last === undefined) return undefined;
      return last.id;
    },
  });

  const seen = new Set<string>();
  const activities = (activityQuery.data?.pages.flatMap((page) => page.activity) ?? []).filter((row) => {
    if (seen.has(row.id)) return false;
    seen.add(row.id);
    return true;
  });
  const errorMessage = activityQuery.error === null ? null : errorText(t, activityQuery.error);

  return (
    <Stack gap="md">
      <Group justify="space-between" align="flex-end" wrap="wrap" gap="sm">
        <PageTitle titleKey="page.activity" />
        <Select
          label={t('activity.filterInstance')}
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
      {activityQuery.isPending ? <Loader aria-label={t('common.loading')} role="status" /> : null}
      {activityQuery.data !== undefined && activities.length === 0 ? (
        <Text c="dimmed">{t('activity.empty')}</Text>
      ) : null}
      {activities.length > 0 ? <ActivityList activities={activities} instanceNames={instanceNames} /> : null}
      {activityQuery.hasNextPage ? (
        <Group>
          <Button
            variant="default"
            loading={activityQuery.isFetchingNextPage}
            disabled={activityQuery.isFetchingNextPage}
            onClick={() => void activityQuery.fetchNextPage()}
          >
            {t('activity.loadMore')}
          </Button>
        </Group>
      ) : null}
    </Stack>
  );
}

export const Route = createFileRoute('/_app/activity')({ component: ActivityPage });
