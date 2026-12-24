export function miniAppHref(appId: string, pinned = false) {
  return {
    pathname: pinned ? '/mini-apps/pinned/[appId]' : '/mini-apps/[appId]',
    params: { appId },
  } as const;
}
