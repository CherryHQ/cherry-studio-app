import { application } from '@/backend/core/application';
import type { Provider } from '@/shared/data/types/provider';

import type { RuntimeModel } from '../../types';
import { PiDurableAgentRuntime } from '../PiDurableAgentRuntime';
import { PiModelProbeRuntime } from '../PiModelProbeRuntime';
import { createPiModelResolver } from '../piModelResolver';
import * as piOAuthModels from '../piOAuthModels';
import { PiProviderAccountAdapter } from '../PiProviderAccountAdapter';
import { PiRuntimeService } from '../PiRuntimeService';

const mockProbeSession = { id: 'probe' };
const mockPreflight = { supportsTools: true };

jest.mock('../PiDurableAgentRuntime', () => ({
  PiDurableAgentRuntime: jest.fn(),
}));
jest.mock('../PiModelProbeRuntime', () => ({
  PiModelProbeRuntime: jest.fn(() => ({ open: async () => mockProbeSession })),
}));
jest.mock('../PiProviderAccountAdapter', () => ({
  PiProviderAccountAdapter: jest.fn(),
}));
jest.mock('../piModelResolver', () => ({
  createPiModelResolver: jest.fn(() => ({ preflightModel: () => mockPreflight })),
}));

test('constructs each Pi runtime only when its capability is used', async () => {
  const service = new PiRuntimeService();

  expect(PiDurableAgentRuntime).not.toHaveBeenCalled();
  expect(PiModelProbeRuntime).not.toHaveBeenCalled();
  expect(PiProviderAccountAdapter).not.toHaveBeenCalled();
  expect(createPiModelResolver).not.toHaveBeenCalled();

  await expect(service.preflightModel({} as RuntimeModel)).resolves.toBe(mockPreflight);
  await expect(service.open()).resolves.toBe(mockProbeSession);
  await expect(service.open()).resolves.toBe(mockProbeSession);
  expect(PiModelProbeRuntime).toHaveBeenCalledTimes(1);
  expect(PiDurableAgentRuntime).not.toHaveBeenCalled();
  expect(PiProviderAccountAdapter).not.toHaveBeenCalled();

  const conversations = service.conversations;
  expect(service.conversations).toBe(conversations);
  expect(PiDurableAgentRuntime).toHaveBeenCalledTimes(1);
  expect(createPiModelResolver).toHaveBeenCalledTimes(1);
  expect(PiProviderAccountAdapter).not.toHaveBeenCalled();

  const accounts = service.providerAccounts;
  expect(service.providerAccounts).toBe(accounts);
  expect(PiProviderAccountAdapter).toHaveBeenCalledTimes(1);
});

test('lists models again with a renewed token when the gateway rejects the first', async () => {
  const provider = { id: 'openai-oidc' } as Provider;
  const catalog = { models: [], isComplete: true };
  const rejected = Object.assign(new Error('Unauthorized'), { statusCode: 401 });
  const getAccessToken = jest.fn().mockResolvedValueOnce('old').mockResolvedValueOnce('new');
  jest.spyOn(application, 'get').mockReturnValue({ getAccessToken } as never);
  const list = jest
    .spyOn(piOAuthModels, 'listBearerModels')
    .mockRejectedValueOnce(rejected)
    .mockResolvedValueOnce(catalog);
  const { signal } = new AbortController();
  const service = new PiRuntimeService();

  await expect(service.listAuthenticatedModels(provider, signal)).resolves.toBe(catalog);
  expect(getAccessToken).toHaveBeenLastCalledWith(provider, signal, 'old');
  expect(list.mock.calls.map(([, token]) => token)).toEqual(['old', 'new']);

  getAccessToken.mockResolvedValue('new');
  list.mockRejectedValue(rejected);
  await expect(service.listAuthenticatedModels(provider, signal)).rejects.toBe(rejected);
});
