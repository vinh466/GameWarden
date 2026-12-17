import type { AdapterManifest } from '@gamewarden/contracts';

const FALLBACK_ZONES = ['UTC'];

/** True only when the adapter can read players and announce in game. */
export function adapterAnnounces(manifest: AdapterManifest | null | undefined): boolean {
  return manifest?.commands?.players !== undefined && manifest?.commands?.announce !== undefined;
}

export function adapterHasUpdateCheck(manifest: AdapterManifest | null | undefined): boolean {
  return manifest?.commands?.updateCheck !== undefined;
}

/** IANA time zone names for the select; always includes the stored value, even when Intl does not list it. */
export function timeZoneOptions(current: string): string[] {
  let listed: string[] = [];
  try {
    listed = typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : [];
  } catch {
    listed = [];
  }
  const base = [...(listed.length > 0 ? listed : FALLBACK_ZONES)];
  if (!base.includes('UTC')) base.unshift('UTC');
  if (current !== '' && !base.includes(current)) base.unshift(current);
  return base;
}

export function isValidTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}
