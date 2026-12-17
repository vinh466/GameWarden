import type { InstanceDetail } from '@gamewarden/contracts';

import { isExclusiveJob } from './actions.ts';

/** What the overview says about the image (REQ-LC-012); Core decides, the panel only reads `imageUpdate`. */
export function imageUpdateView(instance: Pick<InstanceDetail, 'imageUpdate'>): InstanceDetail['imageUpdate'] {
  return instance.imageUpdate;
}

/** The Update button works when no exclusive job runs and the server is installed. */
export function canUpdateImage(instance: Pick<InstanceDetail, 'state' | 'activeJob'>): boolean {
  if (instance.state === 'not-installed') return false;
  return instance.activeJob === null || !isExclusiveJob(instance.activeJob.kind);
}
