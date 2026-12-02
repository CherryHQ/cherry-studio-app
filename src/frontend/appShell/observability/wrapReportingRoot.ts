import type { ComponentType } from 'react';

import { observe } from './configureObserve';

/** Preserve Observe's first-render timing above app providers. */
export function wrapReportingRoot<P extends Record<string, unknown>>(component: ComponentType<P>) {
  return observe ? observe.ObserveRoot.wrap(component) : component;
}
