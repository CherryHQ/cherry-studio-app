import type { MessageListItem } from '@/frontend/components/Message';
import { findSwarmDecisionForSession, selectPrimarySwarm } from '@/frontend/hooks/swarm';
import {
  bindWorkerSession,
  buildSwarmContinuationPrompt,
  completeSwarmRun,
  createSwarmRun,
  registerSwarmDecision,
  spawnSwarmWorkers,
} from '@/shared/swarm';

import { resolveSwarmAvatarRenderMode } from '../swarmAvatarPreset';
import { parseSwarmSlashCommand } from '../swarmCommand';
import { hasSwarmToolPart } from '../SwarmMessageCard';

describe('parseSwarmSlashCommand', () => {
  test('parses bare /swarm and /swarm with goal text', () => {
    expect(parseSwarmSlashCommand('/swarm')).toEqual({ goal: '' });
    expect(parseSwarmSlashCommand('  /swarm   ')).toEqual({ goal: '' });
    expect(parseSwarmSlashCommand('/swarm Compare Redis vs SQLite')).toEqual({
      goal: 'Compare Redis vs SQLite',
    });
    expect(parseSwarmSlashCommand('/SWARM\nAudit auth flow\nwith edge cases')).toEqual({
      goal: 'Audit auth flow\nwith edge cases',
    });
  });

  test('ignores non-matching commands and ordinary messages', () => {
    expect(parseSwarmSlashCommand('/swarming fast')).toBeUndefined();
    expect(parseSwarmSlashCommand('/swarm-mode on')).toBeUndefined();
    expect(parseSwarmSlashCommand('Run /swarm later')).toBeUndefined();
    expect(parseSwarmSlashCommand('hello world')).toBeUndefined();
  });
});

describe('swarm UI session selectors', () => {
  test('selectPrimarySwarm prefers an active run over a newer completed run', () => {
    const active = createSwarmRun({
      id: 'swarm-active',
      parentSessionId: 'session-1',
      title: 'Active',
      goal: 'Working',
      now: 1000,
    });
    const completed = completeSwarmRun(
      createSwarmRun({
        id: 'swarm-done',
        parentSessionId: 'session-1',
        title: 'Done',
        goal: 'Finished',
        now: 2000,
      }),
      { summary: 'All set', now: 3000 },
    );

    expect(selectPrimarySwarm([completed, active])?.id).toBe('swarm-active');
    expect(selectPrimarySwarm([completed])?.id).toBe('swarm-done');
    expect(selectPrimarySwarm([])).toBeUndefined();
  });

  test('findSwarmDecisionForSession attributes a waiting worker session to its exact member', () => {
    let run = createSwarmRun({
      id: 'swarm-1',
      parentSessionId: 'session-1',
      title: 'Audit',
      goal: 'Inspect code',
      now: 1000,
    });
    run = spawnSwarmWorkers(run, { name: 'reviewer', brief: 'Review', now: 1100 }).run;
    run = bindWorkerSession(run, 'reviewer', { sessionId: 'child-rev', now: 1150 });
    run = registerSwarmDecision(run, {
      id: 'dec-1',
      memberName: 'reviewer',
      kind: 'approval',
      title: 'Approve tool call',
      sessionId: 'child-rev',
      now: 1200,
    });

    const match = findSwarmDecisionForSession([run], 'child-rev');
    expect(match?.swarm.id).toBe('swarm-1');
    expect(match?.member.name).toBe('reviewer');
    expect(match?.decision?.id).toBe('dec-1');
    expect(match?.queueCount).toBe(1);
    expect(findSwarmDecisionForSession([run], 'unknown-session')).toBeUndefined();
  });

  test('resolveSwarmAvatarRenderMode enforces Hybrid CherryIpAvatar single-spotlight policy', () => {
    expect(
      resolveSwarmAvatarRenderMode({ placement: 'stage', isSpotlight: true, status: 'working' }),
    ).toEqual({ animated: true, cherryState: 'running' });

    expect(
      resolveSwarmAvatarRenderMode({ placement: 'stage', isSpotlight: true, status: 'blocked' }),
    ).toEqual({ animated: true, cherryState: 'paused' });

    // Non-spotlight Stage member and settled Stage spotlight stay static (animated: false)
    expect(
      resolveSwarmAvatarRenderMode({ placement: 'stage', isSpotlight: false, status: 'working' }),
    ).toEqual({ animated: false, cherryState: 'running' });
    expect(
      resolveSwarmAvatarRenderMode({ placement: 'stage', isSpotlight: true, status: 'done' }),
    ).toEqual({ animated: false, cherryState: 'success' });

    // Board, Audit, Capsule, Dock, and Launch placements never animate even if spotlight passed
    for (const placement of ['board', 'audit', 'capsule', 'dock', 'launch'] as const) {
      expect(
        resolveSwarmAvatarRenderMode({ placement, isSpotlight: true, status: 'working' }).animated,
      ).toBe(false);
    }
  });

  test('hasSwarmToolPart detects assistant messages containing swarm_* tools only', () => {
    const makeMessage = (
      role: 'assistant' | 'user',
      parts: readonly Record<string, unknown>[],
    ): MessageListItem =>
      ({
        id: 'm1',
        role,
        status: 'success',
        data: { parts },
      }) as unknown as MessageListItem;

    expect(
      hasSwarmToolPart(
        makeMessage('assistant', [{ type: 'dynamic-tool', toolName: 'swarm_create' }]),
      ),
    ).toBe(true);
    expect(hasSwarmToolPart(makeMessage('assistant', [{ type: 'tool-swarm_spawn' }]))).toBe(true);
    expect(
      hasSwarmToolPart(makeMessage('assistant', [{ type: 'dynamic-tool', toolName: 'read_file' }])),
    ).toBe(false);
    expect(
      hasSwarmToolPart(makeMessage('user', [{ type: 'dynamic-tool', toolName: 'swarm_create' }])),
    ).toBe(false);
  });

  test('buildSwarmContinuationPrompt references existing conversation swarmId cleanly', () => {
    const prompt = buildSwarmContinuationPrompt(
      { id: 'swarm-42', title: 'Security Audit' },
      'Check OAuth refresh token edge cases',
    );
    expect(prompt).toContain('swarm-42');
    expect(prompt).toContain('Security Audit');
    expect(prompt).toContain('Check OAuth refresh token edge cases');
    expect(prompt).toContain('do not create a second Swarm');
  });
});
