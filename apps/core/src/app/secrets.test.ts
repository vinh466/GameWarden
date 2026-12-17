import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createHarness, type Harness } from '../../test/app-harness.ts';
import { redact } from '../shared/redact.ts';
import { registerStoredSecrets } from './context.ts';

let h: Harness;
beforeEach(async () => {
  h = await createHarness();
});
afterEach(async () => {
  await h.drive().catch(() => undefined);
  await h.close();
});

describe('secrets', () => {
  it('generated secrets have the adapter length and are base62', async () => {
    await h.commands.create({ name: 'pal-one', adapterId: 'palworld' }, 'operator');
    const secrets = await h.ctx.secrets.list('pal-one');
    expect(secrets.adminPassword).toMatch(/^[0-9A-Za-z]{24}$/);
    expect(secrets.serverPassword).toMatch(/^[0-9A-Za-z]{10}$/);
  });

  it('a given secret is kept, not generated over', async () => {
    await h.commands.create(
      { name: 'pal-one', adapterId: 'palworld', secrets: { serverPassword: 'friends-only-1' } },
      'operator',
    );
    expect((await h.ctx.secrets.list('pal-one')).serverPassword).toBe('friends-only-1');
    expect(await h.ctx.secrets.get('pal-one', 'serverPassword')).toBe('friends-only-1');
    expect(await h.ctx.secrets.get('pal-one', 'nope')).toBeUndefined();
  });

  it('a given secret must be empty (unset) or at least 8 characters, so redaction can mask it', async () => {
    for (const value of ['abc', '1234567']) {
      await expect(
        h.commands.create({ name: 'pal-one', adapterId: 'palworld', secrets: { serverPassword: value } }, 'operator'),
      ).rejects.toMatchObject({ code: 'invalid', details: { issues: [{ path: 'secrets.serverPassword' }] } });
    }
    expect(await h.ctx.instances.get('pal-one')).toBeUndefined();
    await h.commands.create({ name: 'pal-one', adapterId: 'palworld', secrets: { serverPassword: '' } }, 'operator');
    expect((await h.ctx.secrets.list('pal-one')).serverPassword).toMatch(/^[0-9A-Za-z]{10}$/);
    await h.commands.create(
      { name: 'pal-two', adapterId: 'palworld', secrets: { serverPassword: '12345678' } },
      'operator',
    );
    expect(await h.ctx.secrets.get('pal-two', 'serverPassword')).toBe('12345678');
  });

  it('REQ-QUAL-005: no secret value appears in any job log line or activity row (create, install, start, stop)', async () => {
    await h.commands.create(
      { name: 'pal-one', adapterId: 'palworld', secrets: { serverPassword: 'friends-only-1' } },
      'operator',
    );
    const secrets = Object.values(await h.ctx.secrets.list('pal-one'));
    expect(secrets).toHaveLength(2);
    // The first install attempts fail with an error that quotes the secrets, as a careless runtime might.
    const original = h.runtime.start.bind(h.runtime);
    let failures = 4;
    h.runtime.start = (id) =>
      failures-- > 0 ? Promise.reject(new Error(`cannot start with ${secrets.join(' and ')}`)) : original(id);
    await h.drive();
    expect((await h.ctx.jobs.list({ kind: 'install' }))[0]?.state).toBe('failed');
    await h.commands.install('pal-one', 'operator');
    await h.drive();
    await h.commands.start('pal-one', 'operator');
    await h.drive();
    await h.commands.stop('pal-one', 'operator');
    await h.drive();

    const lines: string[] = [];
    let attempts = 0;
    for (const job of await h.ctx.jobs.list({ instanceId: 'pal-one' })) {
      const full = await h.ctx.jobs.get(job.id);
      lines.push(...(full?.log ?? []).map((entry) => entry.line), job.errorMessage ?? '');
      attempts += (full?.log ?? []).filter((entry) => entry.line.startsWith('attempt ')).length;
    }
    expect(attempts).toBeGreaterThan(0);
    const rows = JSON.stringify(await h.activityRows());
    const everything = `${lines.join('\n')}\n${rows}\n${JSON.stringify(h.events)}`;
    for (const secret of secrets) expect(everything).not.toContain(secret);
    expect(rows).toContain('job.failed');
    expect(lines.join('\n')).toContain('cannot start with ••••');
  });

  it('on Core start every stored secret is registered for redaction', async () => {
    await h.insertInstance({ id: 'old-one', name: 'old-one' });
    const value = 'stored-before-start-7f3a9c';
    await h.ctx.secrets.set('old-one', 'adminPassword', value);
    expect(redact(`x ${value} y`)).toContain(value);
    await registerStoredSecrets(h.ctx);
    expect(redact(`x ${value} y`)).toBe('x •••• y');
  });
});
