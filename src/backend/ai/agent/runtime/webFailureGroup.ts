export const WEB_FAILURE_GROUP = 'web';
export const WEB_LOCAL_FAILURE_GROUP = 'web:local';

export function formatDirectWebFailureGroup(family: string): string {
  const normalized = family.trim().toLowerCase();
  return /^[a-z0-9-]+$/.test(normalized) ? `web:${normalized}` : WEB_FAILURE_GROUP;
}

export function isWebFailureGroup(group: string | undefined): boolean {
  return group === WEB_FAILURE_GROUP || group?.startsWith('web:') === true;
}

export function isOverlappingFailureGroup(target: string, failed: string): boolean {
  if (target === failed) return true;
  if (!isWebFailureGroup(target) || !isWebFailureGroup(failed)) return false;
  return target === WEB_FAILURE_GROUP || failed === WEB_FAILURE_GROUP;
}

export function isFailureGroupBlocked(
  target: string | undefined,
  failedGroups: Iterable<string>,
): boolean {
  if (target === undefined) return false;
  for (const failed of failedGroups) {
    if (isOverlappingFailureGroup(target, failed)) return true;
  }
  return false;
}
