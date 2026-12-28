import { createContext, type PropsWithChildren, use } from 'react';

import type { RouteHeaderRootAction } from '../RouteHeader.types';

const DEFAULT_ROOT_ROUTE_NAMES: readonly string[] = ['index'];
const RouteHeaderRootActionContext = createContext<RouteHeaderRootAction>('back');
const RouteHeaderRootRouteNamesContext = createContext<readonly string[]>(DEFAULT_ROOT_ROUTE_NAMES);

/** Declares the leading action used by the root screen of a route stack. */
export function RouteHeaderProvider({
  children,
  rootAction,
  rootRouteNames = DEFAULT_ROOT_ROUTE_NAMES,
}: PropsWithChildren<{ rootAction: RouteHeaderRootAction; rootRouteNames?: readonly string[] }>) {
  return (
    <RouteHeaderRootActionContext value={rootAction}>
      <RouteHeaderRootRouteNamesContext value={rootRouteNames}>
        {children}
      </RouteHeaderRootRouteNamesContext>
    </RouteHeaderRootActionContext>
  );
}

export function useRouteHeaderRootAction() {
  return use(RouteHeaderRootActionContext);
}

export function useRouteHeaderRootRouteNames() {
  return use(RouteHeaderRootRouteNamesContext);
}
