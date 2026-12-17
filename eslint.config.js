import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: [
      'node_modules/**',
      'spikes/**',
      'images/**',
      'archive/**',
      'docs/**',
      'scripts/**',
      '.claude/**',
      '.worktrees/**',
      '.orchestrator/**',
      'dist/**',
      'coverage/**',
      'apps/panel/src/api/schema.d.ts',
      'apps/panel/src/routeTree.gen.ts',
    ],
  },
  {
    files: ['**/*.js', '**/*.mjs'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
    },
  },
  {
    files: ['**/*.ts', '**/*.tsx'],
    extends: [tseslint.configs.recommendedTypeChecked],
    languageOptions: {
      parserOptions: {
        projectService: {
          allowDefaultProject: ['vitest.config.ts'],
        },
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/consistent-type-imports': 'error',
      '@typescript-eslint/no-floating-promises': 'error',
    },
  },
  {
    files: ['apps/core/src/**/*.ts'],
    rules: {
      'no-console': 'error',
    },
  },
  {
    files: ['apps/core/src/cli.ts', 'apps/core/src/gen.ts', 'apps/core/src/healthcheck.ts'],
    rules: {
      'no-console': 'off',
    },
  },
  {
    files: ['packages/contracts/src/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: ['**/apps/**', '@gamewarden/core', '@gamewarden/core/*'],
        },
      ],
    },
  },
  {
    files: ['apps/core/src/shared/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: ['**/domain/**', '**/app/**', '**/infra/**', '**/api/**', 'node:*'],
        },
      ],
    },
  },
  {
    files: ['apps/core/src/domain/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: ['**/app/**', '**/infra/**', '**/api/**', 'node:*'],
        },
      ],
    },
  },
  {
    files: ['apps/core/src/app/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: ['**/infra/**', '**/api/**', 'node:*'],
        },
      ],
    },
  },
  {
    files: ['apps/core/src/infra/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: ['**/api/**'],
        },
      ],
    },
  },
  {
    files: ['apps/core/src/api/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: ['**/infra/**'],
        },
      ],
    },
  },
  {
    files: ['apps/panel/src/**/*.ts', 'apps/panel/src/**/*.tsx'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            '**/apps/core/**',
            '@gamewarden/core',
            '@gamewarden/core/*',
            '**/packages/contracts/**',
            '**/core/src/**',
          ],
        },
      ],
      '@typescript-eslint/no-import-type-side-effects': 'error',
      '@typescript-eslint/no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: '@gamewarden/contracts',
              allowTypeImports: true,
              message: 'Import types only from @gamewarden/contracts.',
            },
          ],
        },
      ],
    },
  },
);
