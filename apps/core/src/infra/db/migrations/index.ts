import type { Migration } from 'kysely/migration';

import * as initial from './0001-initial.ts';

/** Every migration, in order. Forward only; a merged migration is never edited. */
export const migrations: Record<string, Migration> = {
  '0001-initial': initial,
};
