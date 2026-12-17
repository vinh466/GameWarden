import { afterEach, describe, expect, it, vi } from 'vitest';

import { runCli } from './cli.ts';

function captureIo() {
  let stdout = '';
  let stderr = '';
  return {
    io: {
      stdout: (text: string) => {
        stdout += text;
      },
      stderr: (text: string) => {
        stderr += text;
      },
    },
    stdout: () => stdout,
    stderr: () => stderr,
  };
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('gw CLI', () => {
  it('version prints three fields', () => {
    vi.stubEnv('GW_CORE_ID', 'local');
    vi.stubEnv('GW_VERSION', '1.2.3');
    vi.stubEnv('GW_REVISION', 'abc1234');
    const captured = captureIo();

    const code = runCli(['version'], captured.io);

    expect(code).toBe(0);
    expect(captured.stdout()).toBe('1.2.3 abc1234 local\n');
    expect(captured.stderr()).toBe('');
  });

  it('an unknown command exits 2', () => {
    const captured = captureIo();

    const code = runCli(['nope'], captured.io);

    expect(code).toBe(2);
    expect(captured.stdout()).toBe('');
    expect(captured.stderr()).toContain('Usage: gw <command>');
  });
});
