/** Current APK releases and expo.version use numeric versions. */
export function parseReleaseVersion(value: string): number[] {
  if (!/^\d+(?:\.\d+){0,3}$/.test(value)) {
    throw new Error('Invalid release version');
  }
  const parts = value.split('.').map(Number);
  if (parts.some((part) => !Number.isSafeInteger(part))) {
    throw new Error('Invalid release version');
  }
  return parts;
}

export function compareReleaseVersions(left: string, right: string): number {
  const leftParts = parseReleaseVersion(left);
  const rightParts = parseReleaseVersion(right);
  for (let index = 0; index < Math.max(leftParts.length, rightParts.length); index++) {
    const difference = (leftParts[index] ?? 0) - (rightParts[index] ?? 0);
    if (difference !== 0) return Math.sign(difference);
  }
  return 0;
}

/** Returns a trimmed valid numeric release version string, or `null` when unavailable/invalid. */
export function tryParseReleaseVersion(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  if (!trimmed) return null;
  try {
    parseReleaseVersion(trimmed);
    return trimmed;
  } catch {
    return null;
  }
}
