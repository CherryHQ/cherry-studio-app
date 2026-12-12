import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { CLOUD_PROVIDER_ID, CloudModelSchema, type CloudState } from '@/shared/contracts/cloud';
import { createUniqueModelId } from '@/shared/data/types/model';

import { useModelSettingsSelectedModels } from '../ModelSettingsScreen';

const mockProvider = { id: CLOUD_PROVIDER_ID, isEnabled: true, name: 'CherryAI' };
const mockProviders = [mockProvider];
const mockModels = ['chat-only', 'chat-and-translate'].map((modelId) => ({
  id: createUniqueModelId(CLOUD_PROVIDER_ID, modelId),
  modelId,
  providerId: CLOUD_PROVIDER_ID,
  name: modelId,
  capabilities: [],
  isEnabled: true,
  isHidden: false,
}));
const mockCloud: CloudState = {
  phase: 'ready',
  isRefreshing: false,
  account: {
    account: { id: 'me', status: 'active' },
    device: { id: 'phone' },
    entitlements: [
      {
        plan_id: 'plus',
        is_free: false,
        status: 'active',
        model_ids: mockModels.map((model) => model.modelId),
      },
    ],
    measured_at: '2026-11-19T00:00:00Z',
    quota_pools: [],
  },
  plans: null,
  models: [
    CloudModelSchema.parse({ id: 'chat-only', available_features: ['chat'] }),
    CloudModelSchema.parse({ id: 'chat-and-translate', available_features: ['chat', 'translate'] }),
  ],
};

jest.mock('@cherrystudio/ui/components', () => ({}));
jest.mock('@/frontend/appShell/navigation', () => ({}));
jest.mock('@/frontend/components/Avatar', () => ({}));
jest.mock('@/frontend/components/Policy', () => ({ withResourcePolicy: (view: unknown) => view }));
jest.mock('@/frontend/data/hooks', () => ({}));
jest.mock('../../components/SettingsScrollPage', () => ({}));
jest.mock('@/frontend/components/ModelPicker', () => ({
  MODEL_SETTING_KINDS: ['default', 'translate', 'painting', 'naming', 'subagent'],
  useModelPickerData: jest.requireActual(
    '@/frontend/components/ModelPicker/hooks/useModelPickerData',
  ).useModelPickerData,
}));
jest.mock('@/frontend/hooks/useCloud', () => ({ useCloud: () => ({ state: mockCloud }) }));
jest.mock('@/frontend/hooks/chat', () => ({
  useModels: () => ({ models: mockModels, modelsQuery: { data: mockModels } }),
  useProviders: () => ({ providers: mockProviders, providersQuery: { data: mockProviders } }),
}));

test.each([
  { modelId: 'chat-only', general: undefined },
  { modelId: 'chat-and-translate', general: 'chat-and-translate' },
])('derives selected settings models for $modelId by use', ({ modelId, general }) => {
  const selectedId = createUniqueModelId(CLOUD_PROVIDER_ID, modelId);
  const selections = {
    default: selectedId,
    translate: selectedId,
    naming: selectedId,
    subagent: selectedId,
    painting: null,
  };
  let selected: ReturnType<typeof useModelSettingsSelectedModels> | undefined;
  function Probe() {
    selected = useModelSettingsSelectedModels(selections);
    return null;
  }
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(<Probe />);
  });
  expect(selected?.default?.model.name).toBe(modelId);
  expect(selected?.subagent?.model.name).toBe(modelId);
  expect(selected?.translate?.model.name).toBe(general);
  expect(selected?.naming?.model.name).toBe(general);
  act(() => renderer.unmount());
});
