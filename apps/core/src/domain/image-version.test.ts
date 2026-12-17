import { describe, expect, it } from 'vitest';

import { imageUpdateStatus } from './image-version.ts';

const REPO = 'ghcr.io/vinh466/gamewarden/palworld';

describe('imageUpdateStatus', () => {
  it.each([
    [`${REPO}:0.1.0`, `${REPO}:0.1.0`, 'none'],
    [`${REPO}:0.1.0`, `${REPO}:0.2.0`, 'available'],
    [`${REPO}:0.9.0`, `${REPO}:0.10.0`, 'available'],
    [`${REPO}:1.0.0-rc.1`, `${REPO}:1.0.0`, 'available'],
    [`${REPO}:1.0.0`, `${REPO}:1.0.0-rc.1`, 'older'],
    [`${REPO}:0.2.0`, `${REPO}:0.1.0`, 'older'],
    [`${REPO}:0.2.0`, `${REPO}:v0.2.0+build5`, 'none'],
    [`${REPO}:0.2.0`, `${REPO}:0.2.0@sha256:abc`, 'available'],
    [`${REPO}:0.1.0`, `other/palworld:0.2.0`, 'none'],
    [`${REPO}:0.1.0`, `evil.example/palworld@sha256:abc`, 'none'],
    [`${REPO}:0.2.0`, `${REPO}:v0.2.0`, 'none'],
    ['gamewarden-fake-game:test', 'gamewarden-fake-game:test-broken', 'available'],
    [`${REPO}@sha256:aaa`, `${REPO}@sha256:bbb`, 'available'],
  ] as const)('%s -> %s is %s', (current, adapter, expected) => {
    expect(imageUpdateStatus(current, adapter)).toBe(expected);
  });
});
