// Hand-written table types for the spike schema (see src/migrations/).
import type { ColumnType, Generated } from 'kysely';

export interface PlayerTable {
  id: Generated<number>;
  name: string;
  /** 64-bit value stored as INTEGER, to test bigint handling. */
  big: ColumnType<bigint | number, bigint, bigint>;
  /** SteamID64 stored as TEXT, the alternative. */
  steam_id: string;
  /** 0/1 in SQLite. */
  is_admin: number;
  /** JSON text. */
  settings: string;
  /** ISO-8601 UTC text. */
  created_at: string;
}

export interface SessionTable {
  id: Generated<number>;
  player_id: number;
  note: string | null;
}

export interface ItemTable {
  id: Generated<number>;
  n: number;
  label: string;
}

export interface DB {
  player: PlayerTable;
  session: SessionTable;
  item: ItemTable;
}
