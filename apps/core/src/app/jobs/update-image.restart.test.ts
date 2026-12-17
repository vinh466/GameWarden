// REQ-LC-012: a Core restart while the new image is still unhealthy (the state an interrupted update-image leaves).
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { adapters, settle } from '../../../test/app-harness.ts';
import { createCoreHarness, INSTANCE_ID as ID, type CoreHarness } from '../../../test/core-harness.ts';
import { buildSpec } from '../spec.ts';

const REPO = 'ghcr.io/vinh466/gamewarden/fake-game';
const OLD = `${REPO}:0.0.9`;
const NEW = `${REPO}:0.1.0`;

let h: CoreHarness;
beforeEach(async () => {
  h = await createCoreHarness();
});
afterEach(async () => {
  await h.close(elapse);
});

async function elapse(seconds: number): Promise<void> {
  for (let i = 0; i < seconds; i += 1) {
    for (let k = 0; k < 3; k += 1) await settle();
    h.clock.advance(1000);
  }
  for (let k = 0; k < 3; k += 1) await settle();
}

describe('update-image across a Core restart', () => {
  it('U9: imageRef is still old; after the restart one crash is counted and the container is recreated on the old ref', async () => {
    await h.insertRunning();
    await h.instances.update(ID, { imageRef: OLD });
    const adapter = adapters.get('fake-game');
    const instance = await h.instances.get(ID);
    if (!adapter || !instance) throw new Error('fixture missing');
    // What the interrupted job left: the new image's container, started and not healthy, and a running job row.
    h.runtime.setStartDelay(10_000_000);
    await h.runtime.ensure(
      ID,
      buildSpec(instance, adapter, {}, { gameBind: '0.0.0.0', defaultMemoryLimit: '' }, { image: NEW }),
    );
    await h.runtime.start(ID);
    await h.jobs.insert({
      id: 'job-old',
      instanceId: ID,
      kind: 'update-image',
      state: 'running',
      step: 'wait-healthy',
      progress: null,
      attempt: 1,
      actor: 'operator',
      errorCode: null,
      errorMessage: null,
      createdAt: h.clock.now(),
      startedAt: h.clock.now(),
      finishedAt: null,
    });
    expect((await h.instances.get(ID))?.imageRef).toBe(OLD);

    h.runtime.setStartDelay(0);
    await h.newCore().start();
    await elapse(130);
    expect(await h.jobs.get('job-old')).toMatchObject({ state: 'failed', errorCode: 'core-restarted' });
    const after = await h.instances.get(ID);
    expect(after).toMatchObject({ imageRef: OLD, state: 'running', crashCount: 1 });
    const container = (await h.runtime.list()).find((entry) => entry.instanceId === ID);
    expect(container?.image).toBe(OLD);
  });
});
