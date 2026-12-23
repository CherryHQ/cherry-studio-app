import { CLOUD_PROVIDER_ID } from '@/shared/contracts/cloud';
import { createUniqueModelId, type Model } from '@/shared/data/types/model';

import { createModelSetupModule } from '../createModelSetupModule';
const model: Model = {
  id: createUniqueModelId('provider', 'chat'),
  providerId: 'provider',
  modelId: 'chat',
  name: 'Chat',
  capabilities: [],
  isEnabled: true,
  isDeprecated: false,
  isHidden: false,
  supportsStreaming: true,
};

function setup() {
  const controller = new AbortController();
  const input = {
    selection: { kind: 'catalog', model },
    agentName: 'Default',
    signal: controller.signal,
  } as const;
  const deps = {
    agents: {
      list: jest.fn().mockResolvedValue({ items: [{ id: 'seed', model: null }], total: 1 }),
      create: jest.fn().mockResolvedValue({ id: 'new', model: model.id }),
      update: jest.fn().mockResolvedValue({ id: 'seed', model: model.id }),
    },
    store: {
      getById: jest.fn().mockResolvedValue(model),
      createDtos: jest.fn().mockResolvedValue([model]),
      update: jest.fn(),
    },
    providers: { enable: jest.fn() },
    providerData: { getByProviderId: jest.fn().mockResolvedValue({}) },
    models: {
      pull: jest.fn().mockResolvedValue({ status: 'changes', preview: { added: [model] } }),
      reconcile: jest.fn(),
    },
    finish: jest.fn(),
  };
  return { ...deps, controller, input, ...createModelSetupModule(deps) };
}
test('binds the seed before finishing, without a chat probe', async () => {
  const { input, completeOnboarding, agents, finish } = setup();
  await expect(completeOnboarding(input)).resolves.toEqual({ agentId: 'seed', modelId: model.id });
  expect(agents.update).toHaveBeenCalledWith('seed', { model: model.id });
  expect(agents.create).not.toHaveBeenCalled();
  expect(agents.update.mock.invocationCallOrder[0]).toBeLessThan(
    finish.mock.invocationCallOrder[0],
  );
});
test('does not finish after failed binding', async () => {
  const { input, completeOnboarding, agents, finish } = setup();
  agents.update.mockRejectedValueOnce(new Error('bind'));
  await expect(completeOnboarding(input)).rejects.toThrow('bind');
  expect(finish).not.toHaveBeenCalled();
});
test('reuses persisted manual models and agents after a failed final write', async () => {
  const { input, completeOnboarding, agents, store, finish } = setup();
  const request = {
    ...input,
    selection: { kind: 'manual', providerId: model.providerId, modelId: ' chat ' } as const,
  };
  store.getById.mockResolvedValueOnce(null);
  agents.list
    .mockResolvedValueOnce({ items: [], total: 0 })
    .mockResolvedValueOnce({ items: [{ id: 'new', model: model.id }], total: 1 });
  finish.mockRejectedValueOnce(new Error('preferences'));
  await expect(completeOnboarding(request)).rejects.toThrow('preferences');
  await expect(completeOnboarding(request)).resolves.toMatchObject({ agentId: 'new' });
  expect(store.createDtos).toHaveBeenCalledTimes(1);
  expect(agents.create).toHaveBeenCalledTimes(1);
});
test('keeps managed cloud switches and credentials unchanged', async () => {
  const { input, completeOnboarding, store, providers, models } = setup();
  const cloud = {
    ...model,
    id: createUniqueModelId(CLOUD_PROVIDER_ID, 'chat'),
    providerId: CLOUD_PROVIDER_ID,
  };
  store.getById.mockResolvedValue(cloud);
  await completeOnboarding({ ...input, selection: { kind: 'catalog', model: cloud } });
  expect(store.update).not.toHaveBeenCalled();
  expect(providers.enable).not.toHaveBeenCalled();
  expect(models.reconcile).not.toHaveBeenCalled();
});
test('enables the stored model before validating the provider', async () => {
  const { input, completeOnboarding, store, providers, finish } = setup();
  store.getById.mockResolvedValue({ ...model, isEnabled: false });
  providers.enable.mockRejectedValueOnce(new Error('configuration'));
  await expect(completeOnboarding(input)).rejects.toThrow('configuration');
  expect(store.update.mock.invocationCallOrder[0]).toBeLessThan(
    providers.enable.mock.invocationCallOrder[0],
  );
  expect(finish).not.toHaveBeenCalled();
});
test('provisions only on explicit request and stops before enable on cancellation', async () => {
  const { input, controller, models, providers, provisionProvider } = setup();
  models.reconcile.mockImplementationOnce(() => controller.abort());
  await expect(provisionProvider('provider', input.signal)).rejects.toThrow();
  expect(models.reconcile).toHaveBeenCalledWith('provider', { toAdd: [model] });
  expect(providers.enable).not.toHaveBeenCalled();
});
