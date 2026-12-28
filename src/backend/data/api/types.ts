import type { ApiImplementation } from '@/shared/data/api/types';

export type LazyRouteGroup = {
  /** Static first segments of all route templates in this group. */
  readonly prefixes: readonly string[];
  readonly load: () => Partial<ApiImplementation>;
};

export type DataApiLazyRouteSource = { readonly lazyGroups: readonly LazyRouteGroup[] };
