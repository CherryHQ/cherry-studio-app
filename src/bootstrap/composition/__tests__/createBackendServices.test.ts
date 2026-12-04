import type { MobileAgentHost } from '@/backend/ai/agent/host/MobileAgentHost';
import type { AiService } from '@/backend/ai/AiService';
import type { McpRuntimeService } from '@/backend/ai/mcp';
import type { CacheService } from '@/backend/data/CacheService';
import type { PreferenceService } from '@/backend/data/PreferenceService';
import { fileContent } from '@/backend/services/file/fileContent';
import type { JobRuntime } from '@/backend/services/jobs/JobRuntime';
import { devicePermissions } from '@/backend/services/permissions';
import type { WebSearchService } from '@/backend/services/webSearch/WebSearchService';

import { createBackendServices } from '../createBackendServices';

const mockResolveFileEntry = jest.fn(() => ({ kind: 'file-entry' }));
const mockDataServices = {
  aiUsageRecord: { kind: 'ai-usage-record' },
  contentSearch: { kind: 'content-search' },
  agentSessionMessage: { kind: 'agent-transcript' },
  dataOnly: { kind: 'data-only' },
  get fileEntry() {
    return mockResolveFileEntry();
  },
  mcpServer: { kind: 'mcp-server' },
  model: { kind: 'model' },
  preference: { kind: 'preference' },
  provider: { kind: 'provider' },
};

const mockCreateDataServices = jest.fn((_dependencies: unknown) => mockDataServices);

jest.mock('../createDataServices', () => ({
  createDataServices: (dependencies: unknown) => mockCreateDataServices(dependencies),
}));

// Preserve the singleton identity without loading native permission providers in this wiring test.
jest.mock('@/backend/services/permissions', () => ({
  devicePermissions: {
    getStatuses: jest.fn(),
    openSystemSettings: jest.fn(),
    request: jest.fn(),
  },
}));

describe('createBackendServices', () => {
  test('assembles ownership modules through their narrow dependencies', () => {
    const agent = {
      kind: 'agent',
    } as unknown as MobileAgentHost;
    const ai = { kind: 'ai' } as unknown as AiService;
    const cache = { kind: 'cache' } as unknown as CacheService;
    const jobRuntime = { kind: 'job-runtime' } as unknown as JobRuntime;
    const mcpRuntime = { kind: 'mcp-runtime' } as unknown as McpRuntimeService;
    const preference = { kind: 'preference' } as unknown as PreferenceService;
    const webSearch = { kind: 'web-search' } as unknown as WebSearchService;

    const resolveAgent = jest.fn(() => agent);
    const resolveMcpRuntime = jest.fn(() => mcpRuntime);
    const services = createBackendServices({
      get agent() {
        return resolveAgent();
      },
      ai,
      cache,
      jobRuntime,
      get mcpRuntime() {
        return resolveMcpRuntime();
      },
      preference,
      webSearch,
    });

    expect(mockCreateDataServices).toHaveBeenCalledWith({ cache, preference });
    expect(resolveAgent).not.toHaveBeenCalled();
    expect(resolveMcpRuntime).not.toHaveBeenCalled();
    expect(mockResolveFileEntry).not.toHaveBeenCalled();
    expect(services.agent).toBe(agent);
    expect(services.mcpRuntime).toBe(mcpRuntime);
    // The platform adapters are module singletons rather than constructed
    // dependencies now, so the bundle must carry those exact instances.
    expect(services).toEqual({
      ...mockDataServices,
      agent,
      ai,
      devicePermissions,
      fileContent,
      jobRuntime,
      mcpRuntime,
      webSearch,
    });
    expect(services.devicePermissions).toBe(devicePermissions);
    expect(services.fileContent).toBe(fileContent);
  });
});
