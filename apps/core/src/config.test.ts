import { describe, expect, it } from 'vitest';

import { loadConfig } from './config.ts';

describe('loadConfig', () => {
  it('uses the documented defaults when nothing is set', () => {
    expect(loadConfig({})).toEqual({
      coreId: 'main',
      dataDir: '/data',
      bind: '127.0.0.1',
      port: 8380,
      allow: '127.0.0.0/8,::1/128,10.0.0.0/8,172.16.0.0/12,192.168.0.0/16,100.64.0.0/10,fc00::/7',
      publicHost: '',
      gameBind: '0.0.0.0',
      timeZone: 'UTC',
      defaultMemoryLimit: '',
      autoStopHours: 0,
      logLevel: 'info',
      dockerSocket: '/var/run/docker.sock',
      adaptersDir: '/app/adapters',
      version: '0.0.0-dev',
      revision: 'unknown',
    });
  });

  it('reads overrides and converts numeric variables', () => {
    const config = loadConfig({
      GW_CORE_ID: 'dev-core',
      GW_DATA_DIR: '/srv/gw',
      GW_BIND: '0.0.0.0',
      GW_PORT: '9381',
      GW_LOG_LEVEL: 'debug',
      GW_AUTO_STOP_HOURS: '12',
      GW_DEFAULT_MEMORY_LIMIT: '6g',
      GW_VERSION: '1.2.3',
      GW_REVISION: 'abcdef0',
    });

    expect(config.coreId).toBe('dev-core');
    expect(config.dataDir).toBe('/srv/gw');
    expect(config.bind).toBe('0.0.0.0');
    expect(config.port).toBe(9381);
    expect(config.logLevel).toBe('debug');
    expect(config.autoStopHours).toBe(12);
    expect(config.defaultMemoryLimit).toBe('6g');
    expect(config.version).toBe('1.2.3');
    expect(config.revision).toBe('abcdef0');
  });

  it('rejects a memory limit that is not digits and m or g, naming the variable', () => {
    expect(() => loadConfig({ GW_DEFAULT_MEMORY_LIMIT: '6GB' })).toThrow(/GW_DEFAULT_MEMORY_LIMIT/);
    expect(loadConfig({ GW_DEFAULT_MEMORY_LIMIT: '' }).defaultMemoryLimit).toBe('');
    expect(loadConfig({ GW_DEFAULT_MEMORY_LIMIT: '512m' }).defaultMemoryLimit).toBe('512m');
  });

  it('rejects a bad core id and names the variable', () => {
    expect(() => loadConfig({ GW_CORE_ID: 'Bad' })).toThrow(/GW_CORE_ID/);
  });

  it('accepts an IANA time zone and rejects an unknown one naming GW_TIME_ZONE', () => {
    expect(loadConfig({ GW_TIME_ZONE: 'Asia/Ho_Chi_Minh' }).timeZone).toBe('Asia/Ho_Chi_Minh');
    expect(() => loadConfig({ GW_TIME_ZONE: 'Mars/Olympus' })).toThrow(/GW_TIME_ZONE/);
  });

  it('reads and validates the test-only announce window', () => {
    expect(loadConfig({}).testAnnounceWindowMs).toBeUndefined();
    expect(loadConfig({ GW_TEST_ANNOUNCE_WINDOW_MS: '60000' }).testAnnounceWindowMs).toBe(60_000);
    for (const bad of ['0', '-5', '1.5', 'abc']) {
      expect(() => loadConfig({ GW_TEST_ANNOUNCE_WINDOW_MS: bad })).toThrow(/GW_TEST_ANNOUNCE_WINDOW_MS/);
    }
  });

  it('rejects port 0 and names the variable', () => {
    expect(() => loadConfig({ GW_PORT: '0' })).toThrow(/GW_PORT/);
  });

  it('lists every bad variable in one error', () => {
    expect(() => loadConfig({ GW_CORE_ID: 'Bad', GW_PORT: '0' })).toThrow(/GW_CORE_ID[\s\S]*GW_PORT/);
  });
});
