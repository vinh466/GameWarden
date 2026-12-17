import { describe, expect, it } from 'vitest';

import { redact, redactSecrets, registerSecret } from './redact.ts';

describe('redact', () => {
  it('replaces a registered secret inside a nested string and deep-copies', () => {
    const secret = 'nested-secret-9f3a';
    registerSecret(secret);
    const input = { outer: { text: `before ${secret} after`, count: 2 }, list: [`x${secret}y`] };

    const output = redact(input);

    expect(output).toEqual({
      outer: { text: 'before •••• after', count: 2 },
      list: ['x••••y'],
    });
    expect(output).not.toBe(input);
    expect(output.outer).not.toBe(input.outer);
    expect(output.list).not.toBe(input.list);
    expect(input.outer.text).toBe(`before ${secret} after`);
  });

  it('masks the value of keys matching password, secret or token regardless of case', () => {
    const input = {
      user: {
        adminPassword: 'short',
        apiToken: { nested: 'value' },
        mySecret: 'hidden',
        name: 'visible',
      },
    };

    expect(redact(input)).toEqual({
      user: {
        adminPassword: '••••',
        apiToken: '••••',
        mySecret: '••••',
        name: 'visible',
      },
    });
  });

  it('does not register values shorter than six characters', () => {
    registerSecret('abcde');

    expect(redact('abcde and abcde')).toBe('abcde and abcde');
  });

  it('replaces every occurrence and escapes regex characters in secrets', () => {
    const secret = 'a+b.c*d?e';
    registerSecret(secret);

    expect(redact(`${secret} / ${secret}`)).toBe('•••• / ••••');
  });

  it('redactSecrets masks registered values but leaves token and secretKeys fields visible', () => {
    const secret = 'api-secret-7c2b';
    registerSecret(secret);
    const input = {
      token: 'visible-token',
      secretKeys: [{ key: 'adminPassword', env: `FAKE_${secret}` }],
      nested: `value ${secret}`,
    };

    expect(redactSecrets(input)).toEqual({
      token: 'visible-token',
      secretKeys: [{ key: 'adminPassword', env: 'FAKE_••••' }],
      nested: 'value ••••',
    });
    expect(input.nested).toBe(`value ${secret}`);
  });
});
