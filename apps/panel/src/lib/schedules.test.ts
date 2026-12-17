import { describe, expect, it } from 'vitest';

import { isValidTimeZone, timeZoneOptions } from './schedules.ts';

describe('schedule helpers', () => {
  it('lists IANA names and always includes the stored value once', () => {
    const options = timeZoneOptions('Asia/Ho_Chi_Minh');
    expect(options).toContain('Asia/Ho_Chi_Minh');
    expect(options).toContain('UTC');
    expect(new Set(options).size).toBe(options.length);

    const custom = timeZoneOptions('Custom/Stored-Zone');
    expect(custom[0]).toBe('Custom/Stored-Zone');
    expect(custom.filter((zone) => zone === 'Custom/Stored-Zone')).toHaveLength(1);
  });

  it('validates IANA time zones', () => {
    expect(isValidTimeZone('Asia/Ho_Chi_Minh')).toBe(true);
    expect(isValidTimeZone('Mars/Olympus')).toBe(false);
  });
});
