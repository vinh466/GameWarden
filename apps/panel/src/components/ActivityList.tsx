import { Card, Group, Stack, Text } from '@mantine/core';
import type { ActivityRow } from '@gamewarden/contracts';

import { useI18n } from '../i18n/index.ts';
import { activityText, actorText } from '../lib/activity.ts';
import { formatTimestamp } from '../lib/instance.ts';

export interface ActivityListProps {
  activities: readonly ActivityRow[];
  instanceNames: ReadonlyMap<string, string>;
}

export function ActivityList({ activities, instanceNames }: ActivityListProps) {
  const { language, t } = useI18n();

  return (
    <Stack gap="xs">
      {activities.map((row) => {
        const when = formatTimestamp(row.at, language);
        const instanceName = row.instanceId === null ? null : (instanceNames.get(row.instanceId) ?? null);
        return (
          <Card key={row.id} withBorder padding="sm">
            <Group gap={6} wrap="wrap" align="baseline">
              <Text size="sm" fw={600}>
                {actorText(t, row.actor)}
              </Text>
              <Text size="sm" c="dimmed" aria-hidden="true">
                ·
              </Text>
              <Text size="sm" {...(row.result === 'failed' ? { c: 'red' } : {})}>
                {activityText(t, row, { language, instanceName })}
              </Text>
              <Text size="sm" c="dimmed" aria-hidden="true">
                ·
              </Text>
              <Text size="sm" c="dimmed">
                {when}
              </Text>
            </Group>
          </Card>
        );
      })}
    </Stack>
  );
}
