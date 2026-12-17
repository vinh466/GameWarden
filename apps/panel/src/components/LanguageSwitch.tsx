import { SegmentedControl } from '@mantine/core';

import { useI18n } from '../i18n/index.ts';

export function LanguageSwitch() {
  const { language, setLanguage, t } = useI18n();
  return (
    <SegmentedControl
      size="xs"
      aria-label={t('language.label')}
      value={language}
      onChange={(value) => {
        if (value === 'en' || value === 'vi') setLanguage(value);
      }}
      data={[
        { value: 'en', label: t('language.en') },
        { value: 'vi', label: t('language.vi') },
      ]}
    />
  );
}
