import type { ActiveJob, ContainerInfo, State } from './types.ts';

export interface DeriveStateInput {
  installed: boolean;
  faulted: boolean;
  activeJob: ActiveJob;
  container: ContainerInfo | null;
}

export interface DerivedState {
  state: State;
  flags: Array<'unhealthy'>;
}

export function deriveState(input: DeriveStateInput): DerivedState {
  if (input.faulted) {
    return { state: 'faulted', flags: [] };
  }

  const job = input.activeJob;
  if (job?.kind === 'install') {
    return { state: 'installing', flags: [] };
  }
  if (job?.kind === 'update-image') {
    return { state: 'updating', flags: [] };
  }
  if (
    job !== null &&
    (job.kind === 'stop' || job.kind === 'delete' || (job.kind === 'restart' && job.step === 'stop'))
  ) {
    return { state: 'stopping', flags: [] };
  }

  const { container } = input;
  if (container === null) {
    return { state: input.installed ? 'stopped' : 'not-installed', flags: [] };
  }

  const active = container.status === 'running' || container.status === 'restarting';
  if (active && (container.health === 'none' || container.health === 'healthy')) {
    return { state: 'running', flags: [] };
  }
  if (active && container.health === 'starting') {
    return { state: 'starting', flags: [] };
  }
  if (active && container.health === 'unhealthy') {
    return { state: 'running', flags: ['unhealthy'] };
  }

  return { state: input.installed ? 'stopped' : 'not-installed', flags: [] };
}
