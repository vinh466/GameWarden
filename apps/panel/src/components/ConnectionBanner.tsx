import { Alert } from '@mantine/core';

import { useT } from '../i18n/index.ts';

export function ConnectionBanner({ visible }: { visible: boolean }) {
  const t = useT();
  if (!visible) return null;
  return (
    <Alert color="yellow" mb="md" role="status">
      {t('connection.lost')}
    </Alert>
  );
}
