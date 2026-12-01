import { useEffect, useEffectEvent, useRef } from 'react';

import type { UpdateProviderInput } from '@/shared/data/api/schemas/providers';

/** Attempts legacy endpoint repair once for the saved provider being opened. */
export function useProviderEndpointRepair(
  providerId: string | null,
  preparePatch: () => UpdateProviderInput | undefined,
  apply: (patch: UpdateProviderInput) => Promise<unknown>,
) {
  const attempted = useRef<string | null>(null);
  const prepare = useEffectEvent(preparePatch);
  useEffect(() => {
    if (!providerId || attempted.current === providerId) return;
    attempted.current = providerId;
    const patch = prepare();
    if (patch) void apply(patch).catch(() => undefined);
  }, [apply, providerId]);
}
