import { describe, expect, it } from 'vitest';

import { canUpdateImage, imageUpdateView } from './image-update.ts';

describe('imageUpdateView', () => {
  it('passes Core status through', () => {
    for (const imageUpdate of ['available', 'older', 'none'] as const) {
      expect(imageUpdateView({ imageUpdate })).toBe(imageUpdate);
    }
  });
});

describe('canUpdateImage', () => {
  const job = (kind: 'start' | 'restart' | 'update-image') => ({ id: 'j', kind, step: null, progress: null });
  it('needs an installed server and no exclusive job', () => {
    expect(canUpdateImage({ state: 'running', activeJob: null })).toBe(true);
    expect(canUpdateImage({ state: 'stopped', activeJob: job('start') })).toBe(true);
    expect(canUpdateImage({ state: 'not-installed', activeJob: null })).toBe(false);
    expect(canUpdateImage({ state: 'running', activeJob: job('restart') })).toBe(false);
    expect(canUpdateImage({ state: 'updating', activeJob: job('update-image') })).toBe(false);
  });
});
