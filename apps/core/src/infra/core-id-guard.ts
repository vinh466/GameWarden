// A data folder belongs to one Core id: the first start stores it, a later start with another id is refused (REQ-OPS-007).
import type { Kysely } from 'kysely';

import { getSetting, setSetting } from './db/repos/settings.ts';
import type { DB } from './db/schema.ts';

export const CORE_ID_SETTING = 'core.id';

export function coreIdMismatchMessage(stored: string, coreId: string, dataDir: string): string {
  return `The data folder ${dataDir} belongs to Core "${stored}" but GW_CORE_ID is "${coreId}"; refusing to start so this Core cannot act on the containers and volumes of "${coreId}". Fix GW_CORE_ID or point GW_DATA_DIR at the right folder.`;
}

/** Stores the Core id on the first start; throws when a stored id differs from `coreId`. */
export async function assertCoreId(db: Kysely<DB>, coreId: string, dataDir: string): Promise<void> {
  const stored = await getSetting<string>(db, CORE_ID_SETTING);
  if (stored === undefined) {
    await setSetting(db, CORE_ID_SETTING, coreId);
    return;
  }
  if (stored !== coreId) throw new Error(coreIdMismatchMessage(stored, coreId, dataDir));
}
