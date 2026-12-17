import type { Generated } from 'kysely';

export interface OperatorTable {
  id: string;
  username: string;
  password_hash: string;
  created_at: string;
}

export interface SessionTable {
  id: string;
  operator_id: string;
  created_at: string;
  expires_at: string;
  last_seen_at: string;
}

export interface ApiTokenTable {
  id: string;
  name: string;
  scope: string;
  token_hash: string;
  created_at: string;
  last_used_at: string | null;
  revoked_at: string | null;
}

export interface SettingTable {
  key: string;
  value: string;
}

export interface InstanceTable {
  id: string;
  name: string;
  adapter_id: string;
  image_ref: string;
  desired: string;
  state: string;
  flags: string;
  ports: string;
  settings: string;
  memory_limit: string | null;
  installed_at: string | null;
  build_id: string | null;
  available_build_id: string | null;
  faulted_reason: string | null;
  faulted_at: string | null;
  crash_count: Generated<number>;
  crash_window_start: string | null;
  next_restart_at: string | null;
  last_exit_at: string | null;
  last_exit_code: number | null;
  running_since: string | null;
  last_started_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface InstanceSecretTable {
  instance_id: string;
  key: string;
  value: string;
}

export interface JobTable {
  id: string;
  instance_id: string | null;
  kind: string;
  state: string;
  step: string | null;
  progress: number | null;
  attempt: Generated<number>;
  actor: string;
  error_code: string | null;
  error_message: string | null;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
}

export interface JobLogTable {
  job_id: string;
  seq: number;
  at: string;
  line: string;
}

export interface ScheduleTable {
  instance_id: string;
  kind: string;
  enabled: Generated<number>;
  time_of_day: string | null;
  interval_minutes: number | null;
  time_zone: string | null;
  next_run_at: string | null;
  last_run_at: string | null;
}

export interface ActivityTable {
  id: string;
  at: string;
  actor: string;
  action: string;
  instance_id: string | null;
  job_id: string | null;
  result: string;
  details: string | null;
}

export interface DB {
  operator: OperatorTable;
  session: SessionTable;
  api_token: ApiTokenTable;
  setting: SettingTable;
  instance: InstanceTable;
  instance_secret: InstanceSecretTable;
  job: JobTable;
  job_log: JobLogTable;
  schedule: ScheduleTable;
  activity: ActivityTable;
}
