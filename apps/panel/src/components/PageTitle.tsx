import { Title } from '@mantine/core';

import { useT, type TranslationKey } from '../i18n/index.ts';

export function PageTitle({ titleKey }: { titleKey: TranslationKey }) {
  const t = useT();
  return <Title order={1}>{t(titleKey)}</Title>;
}
