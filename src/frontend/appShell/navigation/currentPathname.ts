import { usePathname } from 'expo-router';
import { useLayoutEffect } from 'react';

let currentPathname = '/';

/** Reads the latest committed pathname without subscribing a component to route changes. */
export function getCurrentPathname(): string {
  return currentPathname;
}

export function setCurrentPathname(pathname: string): void {
  currentPathname = pathname;
}

export function resetCurrentPathname(): void {
  currentPathname = '/';
}

/** Keeps `currentPathname` synced at the app root so press handlers avoid `usePathname()`. */
export function CurrentPathnameObserver() {
  const pathname = usePathname();
  useLayoutEffect(() => {
    setCurrentPathname(pathname);
  }, [pathname]);
  return null;
}
