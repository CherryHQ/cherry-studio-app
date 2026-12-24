import type { AgentToolBinding } from '@/shared/data/types/agentToolBinding';
import type { ImageGenerationSupport } from '@/shared/data/types/model';
import type { Painting } from '@/shared/data/types/painting';

import { agentToolBindingsPath } from '../paths';
import type { AgentSessionMessagePage } from '../schemas/agentSessionMessages';
import type { AgentSessionEntity } from '../schemas/agentSessions';
import type { ApiClient, CursorPaginationResponse } from '../types';

function compileTimeContract(client: ApiClient, sessionId: string) {
  const sessions: Promise<CursorPaginationResponse<AgentSessionEntity>> = client.get(
    '/agent-sessions',
    {
      query: { agentId: 'agent-1', limit: 20 },
    },
  );
  const session: Promise<AgentSessionEntity> = client.get(`/agent-sessions/${sessionId}`);
  const messages: Promise<AgentSessionMessagePage> = client.get(
    `/agent-sessions/${sessionId}/messages`,
    { query: { aroundMessageId: 'message-1', limit: 12 } },
  );
  const bindings: Promise<{ items: AgentToolBinding[] }> = client.get(
    agentToolBindingsPath('agent-1'),
  );
  // @ts-expect-error a binding collection requires an Agent ID
  agentToolBindingsPath();
  const painting: Promise<Painting> = client.get('/paintings/painting-1');
  const removed: Promise<void> = client.delete('/models/provider::org/model');
  const modelReordered: Promise<void> = client.patch('/model-orders/provider::org/model', {
    body: { position: 'first' },
  });
  const modelsBatchReordered: Promise<void> = client.patch('/models/order:batch', {
    body: { moves: [{ id: 'provider::m', anchor: { position: 'last' } }] },
  });
  const providerReordered: Promise<void> = client.patch('/providers/openai/order', {
    body: { after: 'anthropic' },
  });
  const providersBatchReordered: Promise<void> = client.patch('/providers/order:batch', {
    body: { moves: [{ id: 'openai', anchor: { position: 'first' } }] },
  });
  const imageSupport: Promise<ImageGenerationSupport | null> = client.get(
    '/providers/provider/models/org/model/image-generation-support',
  );

  void client.get('/mcp-servers');
  void client.delete('/mcp-servers/server-1');
  void client.patch('/mcp-servers/server-1', { body: { name: 'Renamed' } });
  // @ts-expect-error a direct request needs a concrete server ID
  void client.get('/mcp-servers/:id');
  // @ts-expect-error server updates require a body
  void client.patch('/mcp-servers/server-1', {});
  // @ts-expect-error list endpoints do not accept a server patch
  void client.patch('/mcp-servers', { body: { name: 'Renamed' } });
  // @ts-expect-error the history request requires its lineage ID
  void client.get('/files/history');
  // @ts-expect-error a model batch delete requires a query
  void client.delete('/models');
  // @ts-expect-error a nested resource cannot inherit its parent endpoint's method
  void client.delete('/agents/agent-1/avatar');
  // @ts-expect-error sessions only accepts its declared query fields
  void client.get('/agent-sessions', { query: { page: 1 } });
  // @ts-expect-error message pages do not accept the session-list agent filter
  void client.get(`/agent-sessions/${sessionId}/messages`, { query: { agentId: 'agent-1' } });
  // @ts-expect-error session details do not accept pagination parameters
  void client.get(`/agent-sessions/${sessionId}`, { query: { limit: 12 } });
  // @ts-expect-error model creation requires an array body
  void client.post('/models', { body: { modelId: 'm', providerId: 'p' } });

  return {
    bindings,
    imageSupport,
    messages,
    modelReordered,
    modelsBatchReordered,
    painting,
    providerReordered,
    providersBatchReordered,
    removed,
    session,
    sessions,
  };
}

describe('ApiClient endpoint inference', () => {
  it('keeps the compile-time contract reachable without a runtime adapter', () => {
    expect(typeof compileTimeContract).toBe('function');
  });
});
