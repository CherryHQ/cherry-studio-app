import type { RuntimeModel } from '../../types';
import { PiDurableAgentRuntime } from '../PiDurableAgentRuntime';
import { PiModelProbeRuntime } from '../PiModelProbeRuntime';
import { createPiModelResolver } from '../piModelResolver';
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
