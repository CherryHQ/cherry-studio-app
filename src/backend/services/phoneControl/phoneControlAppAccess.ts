export function phoneControlAppBlocked(packageName: string) {
  return {
    status: 'app_blocked',
    targetPackageName: packageName,
    summary: `Phone Control access to Android package ${packageName} is blocked by the device owner.`,
  } as const;
}
