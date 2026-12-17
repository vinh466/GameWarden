import '@mantine/core/styles.css';
import { MantineProvider, darken, defaultCssVariablesResolver, type CSSVariablesResolver } from '@mantine/core';
import { QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider } from '@tanstack/react-router';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import { queryClient } from './api/queryClient.ts';
import { I18nProvider } from './i18n/index.ts';
import { router } from './router.ts';

const cssVariablesResolver: CSSVariablesResolver = (theme) => {
  const variables = defaultCssVariablesResolver(theme);
  const light: Record<string, string> = {
    ...variables.light,
    '--mantine-color-dimmed': 'var(--mantine-color-gray-7)',
  };
  // Mantine's default light-variant text on shade 1 misses AA for several palette colours (green, yellow, …).
  for (const [name, palette] of Object.entries(theme.colors)) {
    const darkest = palette[9];
    if (typeof darkest === 'string') {
      light[`--mantine-color-${name}-light-color`] = darken(darkest, 0.3);
    }
  }
  return {
    ...variables,
    light,
    dark: { ...variables.dark, '--mantine-color-dimmed': 'var(--mantine-color-dark-1)' },
  };
};

const container = document.getElementById('root');
if (!container) throw new Error('Root element not found');

createRoot(container).render(
  <StrictMode>
    <MantineProvider defaultColorScheme="auto" theme={{ primaryShade: 8 }} cssVariablesResolver={cssVariablesResolver}>
      <I18nProvider>
        <QueryClientProvider client={queryClient}>
          <RouterProvider router={router} />
        </QueryClientProvider>
      </I18nProvider>
    </MantineProvider>
  </StrictMode>,
);
