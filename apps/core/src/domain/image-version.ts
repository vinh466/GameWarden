/** Whether an adapter's pinned image is a possible update for an instance's image (REQ-LC-012). */
export type ImageUpdateStatus = 'none' | 'available' | 'older';

interface Semver {
  core: [number, number, number];
  prerelease: string[];
}

const SEMVER = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;

function parseSemver(text: string): Semver | null {
  const match = SEMVER.exec(text);
  if (!match) return null;
  return {
    core: [Number(match[1]), Number(match[2]), Number(match[3])],
    prerelease: match[4] === undefined ? [] : match[4].split('.'),
  };
}

function comparePrerelease(a: string[], b: string[]): number {
  // A release is newer than any of its prereleases.
  if (a.length === 0 || b.length === 0) return a.length === b.length ? 0 : a.length === 0 ? 1 : -1;
  for (let i = 0; i < Math.max(a.length, b.length); i += 1) {
    const left = a[i];
    const right = b[i];
    if (left === undefined) return -1;
    if (right === undefined) return 1;
    const leftNum = /^\d+$/.test(left);
    const rightNum = /^\d+$/.test(right);
    if (leftNum && rightNum) {
      if (Number(left) !== Number(right)) return Number(left) < Number(right) ? -1 : 1;
    } else if (leftNum !== rightNum) {
      return leftNum ? -1 : 1;
    } else if (left !== right) {
      return left < right ? -1 : 1;
    }
  }
  return 0;
}

function compareSemver(a: Semver, b: Semver): number {
  for (let i = 0; i < 3; i += 1) {
    const left = a.core[i] ?? 0;
    const right = b.core[i] ?? 0;
    if (left !== right) return left < right ? -1 : 1;
  }
  return comparePrerelease(a.prerelease, b.prerelease);
}

/** `repository` and `tag` (null without one) of `repository[:tag][@digest]`. */
function splitRef(ref: string): { repository: string; tag: string | null } {
  const withoutDigest = ref.split('@')[0] ?? ref;
  const colon = withoutDigest.lastIndexOf(':');
  if (colon <= withoutDigest.lastIndexOf('/')) return { repository: withoutDigest, tag: null };
  return { repository: withoutDigest.slice(0, colon), tag: withoutDigest.slice(colon + 1) };
}

/**
 * Updates only go forward (M5-03 preflight) and never change repository: a reference of another repository is `none`
 * (a local adapter override must not offer a third-party image). Within one repository, two semver tags decide by
 * order (`0.2.0` and `v0.2.0` are equal); when either side is not a semver tag or carries a digest, Core cannot tell
 * the direction, so a different reference counts as available `[A]`.
 */
export function imageUpdateStatus(currentRef: string, adapterRef: string): ImageUpdateStatus {
  if (currentRef === adapterRef) return 'none';
  const current = splitRef(currentRef);
  const adapter = splitRef(adapterRef);
  if (current.repository !== adapter.repository) return 'none';
  const currentVersion = !currentRef.includes('@') && current.tag !== null ? parseSemver(current.tag) : null;
  const adapterVersion = !adapterRef.includes('@') && adapter.tag !== null ? parseSemver(adapter.tag) : null;
  if (currentVersion === null || adapterVersion === null) return 'available';
  const order = compareSemver(adapterVersion, currentVersion);
  if (order > 0) return 'available';
  return order < 0 ? 'older' : 'none';
}
