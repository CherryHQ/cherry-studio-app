import { useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';

import type { CreateModelsDto, UpdateModelDto } from '@/shared/data/api/schemas/models';
import type { CreateProviderInput, UpdateProviderInput } from '@/shared/data/api/schemas/providers';
import type { Model, UniqueModelId } from '@/shared/data/types/model';

import { useMutation } from '../hooks/useDataApi';
import { queryKeys } from '../queryKeys';

export function useCreateProvider() {
  const { trigger } = useMutation('POST', '/providers');
  return useCallback((body: CreateProviderInput) => trigger({ body }), [trigger]);
}

export function useUpdateProvider() {
  const { trigger } = useMutation('PATCH', '/providers/:id');
  return useCallback(
    (id: string, body: UpdateProviderInput) => trigger({ body, params: { id } }),
    [trigger],
  );
}

export function useAddModels() {
  const { trigger } = useMutation('POST', '/models');
  return useCallback((body: CreateModelsDto) => trigger({ body }), [trigger]);
}

export function useRemoveModels() {
  const { trigger } = useMutation('DELETE', '/models');
  return useCallback((ids: UniqueModelId[]) => trigger({ query: { ids } }), [trigger]);
}

export function useUpdateModel() {
  const client = useQueryClient();
  const { trigger } = useMutation('PATCH', '/models/:uniqueModelId*');
  const updateModel = useCallback(
    async (uniqueModelId: UniqueModelId, body: UpdateModelDto) => {
      const saved = await trigger({ body, params: { uniqueModelId } });
      // A queued edit must see the confirmed result before the next render.
      client.setQueryData(queryKeys.models.detail(uniqueModelId), saved);
      return saved;
    },
    [client, trigger],
  );
  const latestModel = useCallback(
    (model: Model) => client.getQueryData<Model>(queryKeys.models.detail(model.id)) ?? model,
    [client],
  );
  return { updateModel, latestModel };
}
