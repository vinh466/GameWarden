import type { InstanceDetail } from '@gamewarden/contracts';

import { isExclusiveJob } from './actions.ts';

export type ImageUpdateView = 'available' | 'older' | 'none';

type ImageFields = Pick<InstanceDetail, 'image' | 'adapterImage' | 'imageUpdateAvailable'>;

/** What the overview says about the image (REQ-LC-012): an update, "adapter pins an older image", or nothing. */
export function imageUpdateView(instance: ImageFields): ImageUpdateView {
  if (instance.imageUpdateAvailable) return 'available';
  if (instance.adapterImage !== null && instance.adapterImage !== instance.image) return 'older';
  return 'none';
}

/** The Update button works when no exclusive job runs and the server is installed. */
export function canUpdateImage(instance: Pick<InstanceDetail, 'state' | 'activeJob'>): boolean {
  if (instance.state === 'not-installed') return false;
  return instance.activeJob === null || !isExclusiveJob(instance.activeJob.kind);
}
