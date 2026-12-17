import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const cli = fileURLToPath(new URL('./cli.ts', import.meta.url));

function run(args: string[]) {
  return spawnSync(process.execPath, [cli, ...args], {
    encoding: 'utf8',
    env: { GW_CORE_ID: 'local', GW_VERSION: '1.2.3', GW_REVISION: 'abc1234' },
  });
}

describe('gw CLI', () => {
  it('version prints three fields', () => {
    const result = run(['version']);

    expect(result.status).toBe(0);
    expect(result.stdout).toBe('1.2.3 abc1234 local\n');
    expect(result.stderr).toBe('');
  });

  it('an unknown command exits 2', () => {
    const result = run(['nope']);

    expect(result.status).toBe(2);
    expect(result.stdout).toBe('');
    expect(result.stderr).toContain('Usage: gw <command>');
  });
});
