import { findSwarmDecisionForSession, selectPrimarySwarm } from '@/frontend/hooks/swarm';
import {
  bindWorkerSession,
  completeSwarmRun,
  createSwarmRun,
  registerSwarmDecision,
  spawnSwarmWorkers,
} from '@/shared/swarm';

import { parseSwarmSlashCommand } from '../swarmCommand';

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
});
