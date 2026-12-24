import { useToast } from '@cherrystudio/ui/components';
import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useMutation } from '@/frontend/data';
import type { Model } from '@/shared/data/types/model';

import {
  PROVIDER_DEFAULT_ENDPOINT_SELECTION,
  type ProviderModelEndpointSelection,
} from '../utils/providerModelEndpoint';

export function useProviderModelEndpointUpdate() {
  const { t } = useTranslation();
  const { toast } = useToast();
  const updateMutation = useMutation('PATCH', '/models/:uniqueModelId*');
  const updateModel = updateMutation.trigger;
  const [updatingModelId, setUpdatingModelId] = useState<string>();

  const updateEndpoint = useCallback(
    async (model: Model, selection: ProviderModelEndpointSelection) => {
      if (updatingModelId) {
        return false;
      }

      setUpdatingModelId(model.id);
      try {
        await updateModel({
          body: {
            endpointTypes: selection === PROVIDER_DEFAULT_ENDPOINT_SELECTION ? [] : [selection],
          },
          params: { uniqueModelId: model.id },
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
