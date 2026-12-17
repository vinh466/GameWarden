import type { Migration } from 'kysely/migration';

import * as initial from './0001-initial.ts';
import * as scheduler from './0002-scheduler.ts';

/** Every migration, in order. Forward only; a merged migration is never edited. */
export const migrations: Record<string, Migration> = {
  '0001-initial': initial,
  '0002-scheduler': scheduler,
};
