import { useToast } from '@cherrystudio/ui/components';
import { useCallback, useState } from 'react';

import { useUpdateModel } from '@/frontend/data/providers/useCatalogMutations';
import { useI18n } from '@/frontend/i18n';
import type { Model } from '@/shared/data/types/model';

import {
  PROVIDER_DEFAULT_ENDPOINT_SELECTION,
  type ProviderModelEndpointSelection,
} from '../utils/providerModelEndpoint';

export function useProviderModelEndpointUpdate() {
  const { t } = useI18n();
  const { toast } = useToast();
  const { updateModel } = useUpdateModel();
  const [updatingModelId, setUpdatingModelId] = useState<string>();

  const updateEndpoint = useCallback(
    async (model: Model, selection: ProviderModelEndpointSelection) => {
      if (updatingModelId) {
        return false;
      }

      setUpdatingModelId(model.id);
      try {
        await updateModel(model.id, {
          endpointTypes: selection === PROVIDER_DEFAULT_ENDPOINT_SELECTION ? [] : [selection],
        });
        return true;
      } catch {
        toast.show({
          label: t('settings.provider.models.endpoint.updateFailed'),
          variant: 'danger',
        });
        return false;
      } finally {
        setUpdatingModelId(undefined);
      }
    },
    [t, toast, updateModel, updatingModelId],
  );

  return { updateEndpoint, updatingModelId };
}
