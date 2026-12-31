import type { NetworkRegion } from './configServiceResolve';

export type RepositorySource = 'gitcode' | 'github';

/** Unknown egress retains the existing domestic-first distribution policy. */
export function regionalOrder<T>(
  region: NetworkRegion | null,
  domestic: T,
  global: T,
): readonly T[] {
  return region === 'GLOBAL' ? [global, domestic] : [domestic, global];
}

export function repositorySourceOrder(region: NetworkRegion | null): readonly RepositorySource[] {
  return regionalOrder<RepositorySource>(region, 'gitcode', 'github');
}
