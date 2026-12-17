import { describe, expect, it } from 'vitest';

import { canUpdateImage, imageUpdateView } from './image-update.ts';

describe('imageUpdateView', () => {
  it('shows an update, the older-image note, or nothing', () => {
    expect(imageUpdateView({ image: 'a:1', adapterImage: 'a:2', imageUpdateAvailable: true })).toBe('available');
    expect(imageUpdateView({ image: 'a:2', adapterImage: 'a:1', imageUpdateAvailable: false })).toBe('older');
    expect(imageUpdateView({ image: 'a:1', adapterImage: 'a:1', imageUpdateAvailable: false })).toBe('none');
    expect(imageUpdateView({ image: 'a:1', adapterImage: null, imageUpdateAvailable: false })).toBe('none');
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
