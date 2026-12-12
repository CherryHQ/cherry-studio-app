import { useMemo } from 'react';

import { useModelSettingSelections } from '@/frontend/components/ModelPicker';
import type { UniqueModelId } from '@/shared/data/types/model';

export function useProtectedProviderModelIds(): ReadonlySet<UniqueModelId> {
  const { selections } = useModelSettingSelections();
  return useMemo(
    () => new Set(Object.values(selections).filter((id): id is UniqueModelId => id !== null)),
    [selections],
  );
}
