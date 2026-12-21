import {
  ContentSearchQuerySchema,
  EntitySearchQuerySchema,
  SESSION_MESSAGE_SEARCH_ROLES,
} from '../search';

describe('search api schemas', () => {
  test('keeps only content roles used by Agent Session search', () => {
    expect(SESSION_MESSAGE_SEARCH_ROLES).toEqual(['user', 'assistant', 'system']);
  });

  test('accepts Agent and Session entity targets and rejects retired chat types', () => {
    expect(
      EntitySearchQuerySchema.parse({
        agentId: 'agent-1',
        q: 'needle',
        types: ['agent', 'session'],
      }),
    ).toEqual({ agentId: 'agent-1', q: 'needle', types: ['agent', 'session'] });
    expect(EntitySearchQuerySchema.safeParse({ q: 'needle', types: ['assistant'] }).success).toBe(
      false,
    );
  });

  test('scopes content search by session and rejects the retired topic field', () => {
    expect(
      ContentSearchQuerySchema.parse({
        agentId: 'agent-1',
        q: 'needle',
        sessionId: 'session-1',
      }),
    ).toEqual({ agentId: 'agent-1', q: 'needle', sessionId: 'session-1' });
    expect(ContentSearchQuerySchema.safeParse({ q: 'needle', topicId: 'topic-1' }).success).toBe(
      false,
    );
  });
});
