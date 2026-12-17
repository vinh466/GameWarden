import { spawn } from 'node:child_process';

const children = [
  spawn(process.execPath, ['--watch', 'apps/core/src/main.ts'], {
    stdio: 'inherit',
    env: { ...process.env, GW_CORE_ID: 'local', GW_DATA_DIR: './.data' },
  }),
  spawn('pnpm', ['--filter', '@gamewarden/panel', 'dev'], { stdio: 'inherit' }),
];

let stopping = false;

function stop(code) {
  if (stopping) return;
  stopping = true;
  for (const child of children) {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
  }
  process.exitCode = code;
}

process.on('SIGINT', () => stop(0));
process.on('SIGTERM', () => stop(0));

for (const child of children) {
  child.on('exit', (code, signal) => {
    if (!stopping) stop(code ?? (signal === null ? 1 : 0));
  });
}
