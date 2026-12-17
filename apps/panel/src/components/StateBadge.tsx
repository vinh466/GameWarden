import { Badge, Loader, type BadgeVariant } from '@mantine/core';
import type { InstanceSummary } from '@gamewarden/contracts';

import { useT, type TranslationKey } from '../i18n/index.ts';

type InstanceState = InstanceSummary['state'];
type StateColor = 'green' | 'blue' | 'gray' | 'red';

interface StateStyle {
  color: StateColor;
  variant: BadgeVariant;
  loading: boolean;
  labelKey: TranslationKey;
}

const STATE_STYLES: Record<InstanceState, StateStyle> = {
  running: { color: 'green', variant: 'light', loading: false, labelKey: 'state.running' },
  starting: { color: 'blue', variant: 'light', loading: true, labelKey: 'state.starting' },
  stopping: { color: 'blue', variant: 'light', loading: true, labelKey: 'state.stopping' },
  installing: { color: 'blue', variant: 'light', loading: true, labelKey: 'state.installing' },
  updating: { color: 'blue', variant: 'light', loading: true, labelKey: 'state.updating' },
  stopped: { color: 'gray', variant: 'light', loading: false, labelKey: 'state.stopped' },
  'not-installed': { color: 'gray', variant: 'outline', loading: false, labelKey: 'state.not-installed' },
  faulted: { color: 'red', variant: 'light', loading: false, labelKey: 'state.faulted' },
};

export function StateBadge({ state }: { state: InstanceState }) {
  const t = useT();
  const style = STATE_STYLES[state];
  return (
    <Badge
      color={style.color}
      variant={style.variant}
      leftSection={
        style.loading ? (
          <Loader size={12} color={style.color} role="status" aria-label={t('state.working')} />
        ) : undefined
      }
    >
      {t(style.labelKey)}
    </Badge>
  );
}
