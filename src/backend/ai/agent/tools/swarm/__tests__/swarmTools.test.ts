import { MemorySwarmStore, SwarmService } from '@/backend/services/swarm';
import { bindWorkerSession } from '@/shared/swarm';

import { createSwarmTools } from '../swarmTools';

function abortSignal(): AbortSignal {
  return new AbortController().signal;
}

describe('swarmTools', () => {
  test('exposes all 6 tools to coordinator and runs full create -> spawn -> post -> status -> complete flow', async () => {
    const service = new SwarmService(new MemorySwarmStore());
    const tools = createSwarmTools(service, {
      sessionId: 'session-1',
      originMessageId: 'msg-1',
    });

    expect(tools.map((tool) => tool.providerName)).toEqual([
      'swarm_create',
      'swarm_spawn',
      'swarm_post',
      'swarm_status',
      'swarm_complete',
      'swarm_stop',
    ]);

    const byName = new Map(tools.map((tool) => [tool.providerName, tool]));

    const createRes = await byName.get('swarm_create')!.execute({
      toolCallId: 'c1',
      turnId: 'turn-1',
      input: {
        title: 'Comparison',
        goal: 'Compare options',
        templateId: 'red-blue-review',
      },
      signal: abortSignal(),
    });
    const createdValue = createRes.value as { status: string; swarmId: string };
    expect(createdValue.status).toBe('ok');
    expect(createdValue.swarmId).toBeTruthy();

    const spawnRes = await byName.get('swarm_spawn')!.execute({
      toolCallId: 'c2',
      turnId: 'turn-1',
      input: {
        swarmId: createdValue.swarmId,
        name: 'builder',
        brief: 'Draft proposal',
      },
      signal: abortSignal(),
    });
    expect((spawnRes.value as { status: string; workers: unknown[] }).status).toBe('ok');
    expect((spawnRes.value as { workers: unknown[] }).workers).toHaveLength(1);

    const postRes = await byName.get('swarm_post')!.execute({
      toolCallId: 'c3',
      turnId: 'turn-1',
      input: {
        swarmId: createdValue.swarmId,
        text: '@builder prioritize mobile UX',
        readSince: 0,
      },
      signal: abortSignal(),
    });
    const postValue = postRes.value as { status: string; seq: number; mentions: string[] };
    expect(postValue.status).toBe('ok');
    expect(postValue.seq).toBe(2);
    expect(postValue.mentions).toEqual(['builder']);

    const statusRes = await byName.get('swarm_status')!.execute({
      toolCallId: 'c4',
      turnId: 'turn-1',
      input: { swarmId: createdValue.swarmId, since: 0 },
      signal: abortSignal(),
    });
    const statusValue = statusRes.value as { status: string; messages: unknown[] };
    expect(statusValue.status).toBe('ok');
    expect(statusValue.messages).toHaveLength(2);

    const completeRes = await byName.get('swarm_complete')!.execute({
      toolCallId: 'c5',
      turnId: 'turn-1',
      input: {
        swarmId: createdValue.swarmId,
        summary: 'Final synthesis delivered.',
      },
      signal: abortSignal(),
    });
    expect((completeRes.value as { status: string; swarmStatus: string }).swarmStatus).toBe(
      'completed',
    );
  });

  test('scopes worker tools to assigned swarm and blocks worker full-swarm stop', async () => {
    const store = new MemorySwarmStore();
    const service = new SwarmService(store);
    const run = await service.createSwarm({
      parentSessionId: 'session-1',
      title: 'Worker Scope Test',
      goal: 'Test isolation',
    });
    const spawned = await service.spawnWorkers({
      caller: { role: 'coordinator', sessionId: 'session-1' },
      swarmId: run.id,
      name: 'reviewer',
      brief: 'Review changes',
    });

    await store.saveRun(
      bindWorkerSession(spawned.run, 'reviewer', {
        sessionId: 'child-session-1',
        answerId: 'worker-answer',
      }),
    );
    const workerTools = createSwarmTools(service, {
      sessionId: 'child-session-1',
      originMessageId: 'worker-answer',
      workerContext: {
        swarmId: run.id,
        memberName: 'reviewer',
        parentSessionId: 'session-1',
      },
    });

    expect(workerTools.map((tool) => tool.providerName)).toEqual([
      'swarm_spawn',
      'swarm_post',
      'swarm_status',
      'swarm_stop',
    ]);

    const byName = new Map(workerTools.map((tool) => [tool.providerName, tool]));

    for (const context of [
      { sessionId: 'fork' },
      {
        sessionId: 'wrong-child',
        workerContext: { swarmId: run.id, parentSessionId: 'session-1', memberName: 'reviewer' },
      },
    ]) {
      const tools = createSwarmTools(service, context);
      for (const tool of tools.filter((item) => item.providerName !== 'swarm_create')) {
        const inputs: Record<string, object> = {
          swarm_spawn: { name: 'other', brief: 'do it' },
          swarm_complete: { summary: 'done' },
          swarm_post: { text: 'bad' },
          swarm_stop: { memberName: 'reviewer' },
        };
        const result = await tool.execute({
          toolCallId: 'bad',
          turnId: 'turn-1',
          input: { swarmId: run.id, ...inputs[tool.providerName] },
          signal: abortSignal(),
        });
        expect(result.value).toMatchObject({ error: { code: 'SWARM_NOT_ACTIVE' } });
      }
    }
    expect(await store.get(run.id)).toEqual(
      expect.objectContaining({ status: 'active', nextSeq: 2 }),
    );
    // Cross-swarm access is rejected
    const wrongSwarmRes = await byName.get('swarm_post')!.execute({
      toolCallId: 'w1',
      turnId: 'turn-1',
      input: { swarmId: 'other-swarm', text: 'Should fail' },
      signal: abortSignal(),
    });
    expect((wrongSwarmRes.value as { status: string; error: { code: string } }).error.code).toBe(
      'SWARM_NOT_ACTIVE',
    );

    // Full-swarm stop is rejected for workers
    const stopAllRes = await byName.get('swarm_stop')!.execute({
      toolCallId: 'w2',
      turnId: 'turn-1',
      input: { swarmId: run.id },
      signal: abortSignal(),
    });
    expect((stopAllRes.value as { status: string; error: { code: string } }).error.code).toBe(
      'CYCLIC_OR_FORBIDDEN_STOP',
    );

    // Self-stop is also rejected for workers
    const selfStopRes = await byName.get('swarm_stop')!.execute({
      toolCallId: 'w3',
      turnId: 'turn-1',
      input: { swarmId: run.id, memberName: 'reviewer' },
      signal: abortSignal(),
    });
    expect((selfStopRes.value as { status: string; error: { code: string } }).error.code).toBe(
      'CYCLIC_OR_FORBIDDEN_STOP',
    );
  });
});
