// Containers and volumes that carry one Core id, whatever the database says (ADR-0007, REQ-OPS-007).
import type { DockerClient } from './types.ts';

const PREFIX = 'io.github.vinh466.gamewarden';
export const CORE_LABEL = `${PREFIX}.core`;
export const INSTANCE_LABEL = `${PREFIX}.instance`;

export type OwnedResource = { kind: 'container' | 'volume'; name: string; instanceId: string };

/** Every container (also stopped ones) and volume labelled with `coreId` and an instance id. */
export async function listOwnedResources(
  client: Pick<DockerClient, 'listContainers' | 'listVolumes'>,
  coreId: string,
): Promise<OwnedResource[]> {
  const labels = { [CORE_LABEL]: coreId };
  const [containers, volumes] = await Promise.all([
    client.listContainers({ all: true, labels }),
    client.listVolumes(labels),
  ]);
  const found: OwnedResource[] = [];
  for (const container of containers) {
    const instanceId = container.Labels[INSTANCE_LABEL];
    if (container.Labels[CORE_LABEL] !== coreId || instanceId === undefined) continue;
    const name = container.Names[0] ?? container.Id;
    found.push({ kind: 'container', name: name.startsWith('/') ? name.slice(1) : name, instanceId });
  }
  for (const volume of volumes) {
    const instanceId = volume.labels[INSTANCE_LABEL];
    if (volume.labels[CORE_LABEL] !== coreId || instanceId === undefined) continue;
    found.push({ kind: 'volume', name: volume.name, instanceId });
  }
  return found;
}
