import {
  ALL_MENTION_TARGET,
  bindWorkerSession,
  buildSwarmCoordinatorPrompt,
  buildSwarmLaunchDraft,
  completeSwarmRun,
  COORDINATOR_MEMBER_NAME,
  createSwarmRun,
  expandSpawnNames,
  getSwarmTemplate,
  isValidWorkerName,
  markMemberRead,
  MAX_BOARD_HISTORY,
  MAX_SWARM_SPAWN_BATCH,
  MIN_BOARD_HISTORY,
  parseBoardMarkers,
  parseMentions,
  postSwarmMessage,
  readSwarmBoard,
  reconcileInterruptedSwarm,
  registerSwarmDecision,
  resolveSwarmDecision,
  resolveWakeTargets,
  resumeSwarmRun,
  selectPendingDecisionQueue,
  selectSwarmBoard,
  selectSwarmCapsule,
  selectSwarmOverview,
  selectSwarmRoster,
  spawnSwarmWorkers,
  splitMentionSegments,
  stopSwarmMember,
  stopSwarmRun,
  SWARM_TEMPLATES,
  SwarmError,
  transitionMemberStatus,
  USER_ACTOR_NAME,
} from '../index';

function expectSwarmError(fn: () => unknown, code: SwarmError['code']) {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(SwarmError);
    expect((error as SwarmError).code).toBe(code);
    return;
  }
  throw new Error(`Expected SwarmError(${code}) to be thrown`);
}

describe('mentions & worker naming', () => {
  test('validates worker naming rules and rejects reserved names', () => {
    expect(isValidWorkerName('researcher')).toBe(true);
    expect(isValidWorkerName('worker_1-a')).toBe(true);
    expect(isValidWorkerName('1alpha')).toBe(true);
    expect(isValidWorkerName('a'.repeat(24))).toBe(true);

    expect(isValidWorkerName('')).toBe(false);
    expect(isValidWorkerName('UpperCase')).toBe(false);
    expect(isValidWorkerName('-leading-dash')).toBe(false);
    expect(isValidWorkerName('a'.repeat(25))).toBe(false);
    expect(isValidWorkerName(ALL_MENTION_TARGET)).toBe(false);
    expect(isValidWorkerName(COORDINATOR_MEMBER_NAME)).toBe(false);
    expect(isValidWorkerName('coordinator-1')).toBe(false);
    expect(isValidWorkerName(USER_ACTOR_NAME)).toBe(false);
  });

  test('expands single, homogeneous n, and sharded tasks batches', () => {
    expect(expandSpawnNames('reviewer')).toEqual([{ name: 'reviewer' }]);
    expect(expandSpawnNames('analyst', { n: 3 })).toEqual([
      { name: 'analyst-1' },
      { name: 'analyst-2' },
      { name: 'analyst-3' },
    ]);
    expect(expandSpawnNames('researcher', { tasks: ['Facts', 'Risks'] })).toEqual([
      { name: 'researcher-1', sliceTarget: 'Facts' },
      { name: 'researcher-2', sliceTarget: 'Risks' },
    ]);

    expectSwarmError(
      () => expandSpawnNames('worker', { n: 2, tasks: ['A', 'B'] }),
      'INVALID_SPAWN_SPEC',
    );
    expectSwarmError(
      () => expandSpawnNames('worker', { n: MAX_SWARM_SPAWN_BATCH + 1 }),
      'INVALID_SPAWN_SPEC',
    );
    expectSwarmError(() => expandSpawnNames('a'.repeat(23), { n: 2 }), 'INVALID_WORKER_NAME');
  });

  test('parses @mentions and board markers without false positives on email addresses', () => {
    const known = new Set(['coordinator', 'researcher-1', 'researcher-2', 'reviewer']);
    const parsed = parseMentions(
      'Reach test@example.com or @researcher-1 and @researcher and @reviewer and @researcher-1',
      known,
    );
    expect(parsed.isBroadcast).toBe(false);
    expect(parsed.mentions).toEqual(['researcher-1', 'researcher-2', 'reviewer']);

    const broadcast = parseMentions('@all pause and sync', known);
    expect(broadcast.isBroadcast).toBe(true);
    expect(broadcast.mentions).toEqual([]);

    expect(parseBoardMarkers('@coordinator [DONE] ready [blocked]')).toEqual(['done', 'blocked']);
    expect(splitMentionSegments('Hi @reviewer check @all now')).toEqual([
      { kind: 'text', offset: 0, text: 'Hi ' },
      { kind: 'mention', offset: 3, text: '@reviewer', target: 'reviewer' },
      { kind: 'text', offset: 12, text: ' check ' },
      { kind: 'mention', offset: 19, text: '@all', target: 'all' },
      { kind: 'text', offset: 23, text: ' now' },
    ]);
  });
});

describe('swarm state machine & invariants', () => {
  test('creates a swarm run with coordinator and clamped board history', () => {
    const run = createSwarmRun({
      id: 'swarm-1',
      parentSessionId: 'session-1',
      title: 'Architecture Audit',
      goal: 'Evaluate options A and B',
      templateId: 'deep-research-synthesis',
      maxBoardHistory: 5,
      now: 1000,
    });

    expect(run.status).toBe('active');
    expect(run.maxBoardHistory).toBe(MIN_BOARD_HISTORY);
    expect(run.members).toHaveLength(1);
    expect(run.members[0]?.name).toBe(COORDINATOR_MEMBER_NAME);
    expect(run.members[0]?.role).toBe('coordinator');

    const capped = createSwarmRun({
      id: 'swarm-2',
      parentSessionId: 'session-1',
      title: 'Large',
      goal: 'Big goal',
      maxBoardHistory: 50_000,
      now: 1000,
    });
    expect(capped.maxBoardHistory).toBe(MAX_BOARD_HISTORY);
  });

  test('spawns workers, posts public briefs, enforces fork model rule, and rejects duplicates', () => {
    let run = createSwarmRun({
      id: 'swarm-1',
      parentSessionId: 'session-1',
      title: 'Review',
      goal: 'Build and review',
      now: 1000,
    });

    const first = spawnSwarmWorkers(run, {
      name: 'builder',
      brief: 'Draft implementation',
      contextMode: 'fork',
      now: 1100,
    });
    run = first.run;
    expect(first.spawned).toHaveLength(1);
    expect(first.spawned[0]?.contextMode).toBe('fork');
    expect(first.boardMessages[0]?.seq).toBe(1);
    expect(first.boardMessages[0]?.text).toContain('@builder');

    // Forked workers cannot override modelId
    expectSwarmError(
      () =>
        spawnSwarmWorkers(run, {
          name: 'fork-bad',
          brief: 'Invalid fork model',
          contextMode: 'fork',
          modelId: 'openai:gpt-4.1',
        }),
      'FORK_MODEL_OVERRIDE_FORBIDDEN',
    );

    // Duplicate names are rejected
    expectSwarmError(
      () =>
        spawnSwarmWorkers(run, {
          name: 'builder',
          brief: 'Duplicate',
        }),
      'DUPLICATE_MEMBER',
    );

    // Fresh worker may pin a custom model
    const second = spawnSwarmWorkers(run, {
      name: 'reviewer',
      brief: 'Audit implementation',
      contextMode: 'fresh',
      modelId: 'anthropic:claude-sonnet',
      now: 1200,
    });
    expect(second.spawned[0]?.modelId).toBe('anthropic:claude-sonnet');
  });

  test('enforces status transitions, [done]/[blocked] markers, and wake routing', () => {
    let run = createSwarmRun({
      id: 'swarm-1',
      parentSessionId: 'session-1',
      title: 'Research',
      goal: 'Compare approaches',
      now: 1000,
    });
    run = spawnSwarmWorkers(run, {
      name: 'researcher',
      brief: 'Investigate',
      tasks: ['Pros', 'Cons'],
      now: 1100,
    }).run;

    // researcher-1 completes its slice with an artifact
    const donePost = postSwarmMessage(run, {
      author: 'researcher-1',
      text: '@coordinator [done] Collected primary facts.',
      artifacts: [
        {
          id: 'art-1',
          label: 'facts.md',
          producedBy: 'researcher-1',
          createdAt: 1200,
        },
      ],
      now: 1200,
    });
    run = donePost.run;
    expect(run.members.find((m) => m.name === 'researcher-1')?.status).toBe('done');
    expect(run.artifacts).toHaveLength(1);
    expect(donePost.wakeTargets).toEqual([]);

    // researcher-2 posts [blocked]
    run = postSwarmMessage(run, {
      author: 'researcher-2',
      text: '@coordinator [blocked] Need scope clarification.',
      now: 1300,
    }).run;
    expect(run.members.find((m) => m.name === 'researcher-2')?.status).toBe('blocked');

    expect(
      postSwarmMessage(run, { author: USER_ACTOR_NAME, text: '@all sync' }).wakeTargets,
    ).toEqual(['researcher-1']);

    // Coordinator wakes @researcher-2 via @mention
    const wakePost = postSwarmMessage(run, {
      author: COORDINATOR_MEMBER_NAME,
      text: '@researcher-2 Focus on mobile latency only.',
      now: 1400,
    });
    run = wakePost.run;
    expect(wakePost.wakeTargets).toEqual(['researcher-2']);
    expect(run.members.find((m) => m.name === 'researcher-2')?.status).toBe('working');

    expect(
      postSwarmMessage(run, { author: USER_ACTOR_NAME, text: '@researcher-2 again' }).wakeTargets,
    ).toEqual([]);
    expect(
      postSwarmMessage(run, { author: USER_ACTOR_NAME, text: '@all sync' }).wakeTargets,
    ).toEqual(['researcher-1']);
    run = transitionMemberStatus(run, 'researcher-2', 'waiting', { now: 1450 });
    // Group mentions wake parked members once and exclude permanently stopped workers.
    run = stopSwarmMember(run, {
      actor: { role: 'coordinator', sessionId: run.parentSessionId },
      target: 'researcher-1',
      now: 1500,
    }).run;
    const groupMsg = postSwarmMessage(run, {
      author: USER_ACTOR_NAME,
      text: '@researcher double check citations',
      now: 1600,
    });
    expect(groupMsg.wakeTargets).toEqual(['researcher-2']);
    expect(resolveWakeTargets(groupMsg.message, run.members)).toEqual(['researcher-2']);
    expect(resolveWakeTargets(groupMsg.message, groupMsg.run.members)).toEqual([]);

    // Stopped worker cannot be revived or post
    expectSwarmError(
      () => transitionMemberStatus(groupMsg.run, 'researcher-1', 'working'),
      'MEMBER_ALREADY_STOPPED',
    );
    expectSwarmError(
      () =>
        postSwarmMessage(groupMsg.run, {
          author: 'researcher-1',
          text: 'Trying to post after stop',
        }),
      'MEMBER_ALREADY_STOPPED',
    );
  });

  test('enforces ownership and anti-cyclic stop invariants', () => {
    let run = createSwarmRun({
      id: 'swarm-1',
      parentSessionId: 'session-1',
      title: 'Hierarchy',
      goal: 'Nested helpers',
      now: 1000,
    });
    run = spawnSwarmWorkers(run, { name: 'lead', brief: 'Own helpers', now: 1100 }).run;
    run = spawnSwarmWorkers(run, { name: 'peer', brief: 'Independent peer', now: 1150 }).run;
    run = spawnSwarmWorkers(run, {
      name: 'helper',
      brief: 'Assist lead',
      ownerName: 'lead',
      now: 1200,
    }).run;

    const caller = (memberName: string) => ({
      role: 'worker' as const,
      memberName,
      sessionId: 'child-' + memberName,
      answerId: 'answer-' + memberName,
      swarmId: run.id,
      parentSessionId: run.parentSessionId,
    });
    for (const name of ['lead', 'peer', 'helper']) run = bindWorkerSession(run, name, caller(name));
    // Coordinator cannot be individually stopped
    expectSwarmError(
      () =>
        stopSwarmMember(run, {
          actor: { role: 'user', sessionId: run.parentSessionId },
          target: COORDINATOR_MEMBER_NAME,
        }),
      'CYCLIC_OR_FORBIDDEN_STOP',
    );
    // Self-stop rejected
    expectSwarmError(
      () => stopSwarmMember(run, { actor: caller('lead'), target: 'lead' }),
      'CYCLIC_OR_FORBIDDEN_STOP',
    );
    // Child cannot stop ancestor (cyclic kill)
    expectSwarmError(
      () => stopSwarmMember(run, { actor: caller('helper'), target: 'lead' }),
      'CYCLIC_OR_FORBIDDEN_STOP',
    );
    // Unrelated peer cannot stop helper
    expectSwarmError(
      () => stopSwarmMember(run, { actor: caller('peer'), target: 'helper' }),
      'CYCLIC_OR_FORBIDDEN_STOP',
    );
    // Owner can stop its own helper
    const stopped = stopSwarmMember(run, { actor: caller('lead'), target: 'helper', now: 1300 });
    expect(stopped.stoppedMember.status).toBe('stopped');
  });

  test('bounds board history while keeping monotonic seq and supports cursor/seqs reads', () => {
    let run = createSwarmRun({
      id: 'swarm-1',
      parentSessionId: 'session-1',
      title: 'High volume',
      goal: 'Test bounded history',
      maxBoardHistory: MIN_BOARD_HISTORY,
      now: 1000,
    });
    run = spawnSwarmWorkers(run, { name: 'worker', brief: 'Go', now: 1001 }).run;

    for (let index = 0; index < 30; index += 1) {
      run = postSwarmMessage(run, {
        author: 'worker',
        text: `Update ${index + 1}`,
        now: 1100 + index,
      }).run;
    }

    expect(run.board).toHaveLength(MIN_BOARD_HISTORY);
    expect(run.nextSeq).toBe(32); // 1 spawn brief + 30 posts => seq 1..31
    expect(run.board[0]?.seq).toBe(12);
    expect(run.board.at(-1)?.seq).toBe(31);

    expect(readSwarmBoard(run, { since: 28 }).map((m) => m.seq)).toEqual([29, 30, 31]);
    expect(readSwarmBoard(run, { seqs: [15, 31, 999] }).map((m) => m.seq)).toEqual([15, 31]);
    expect(readSwarmBoard(run, { limit: 2 }).map((m) => m.seq)).toEqual([30, 31]);

    const readRun = markMemberRead(run, 'coordinator', 31);
    expect(readRun.members.find((m) => m.name === 'coordinator')?.lastReadSeq).toBe(31);
  });

  test('tracks centralized pending decisions, clean teardown, and restart reconciliation', () => {
    let run = createSwarmRun({
      id: 'swarm-1',
      parentSessionId: 'session-1',
      title: 'Approvals',
      goal: 'Verify approval queue',
      now: 1000,
    });
    run = spawnSwarmWorkers(run, { name: 'builder', brief: 'Write file', now: 1100 }).run;
    run = bindWorkerSession(run, 'builder', { sessionId: 'child-1', answerId: 'ans-1', now: 1150 });
    run = registerSwarmDecision(run, {
      id: 'dec-1',
      memberName: 'builder',
      kind: 'approval',
      title: 'Approve write_file',
      sessionId: 'child-1',
      now: 1200,
    });

    expect(selectPendingDecisionQueue(run)).toHaveLength(1);
    expect(run.members.find((m) => m.name === 'builder')?.status).toBe('blocked');

    // Mentioning a decision-blocked worker must NOT wake or transition it while a decision is pending
    const blockedMention = postSwarmMessage(run, {
      author: USER_ACTOR_NAME,
      text: '@builder status update?',
      now: 1250,
    });
    expect(blockedMention.wakeTargets).toEqual([]);
    expect(blockedMention.run.members.find((m) => m.name === 'builder')?.status).toBe('blocked');

    const resolved = resolveSwarmDecision(run, {
      decisionId: 'dec-1',
      status: 'resolved',
      now: 1300,
    });
    expect(selectPendingDecisionQueue(resolved)).toHaveLength(0);
    expect(resolved.members.find((m) => m.name === 'builder')?.status).toBe('working');

    // Reconciling an interrupted active run cancels pending decisions and stops unfinished workers
    const interrupted = reconcileInterruptedSwarm(run, 1400);
    expect(interrupted.status).toBe('stopped');
    expect(selectPendingDecisionQueue(interrupted)).toHaveLength(0);
    expect(interrupted.members.find((m) => m.name === 'builder')?.status).toBe('stopped');

    // Completing an active run posts final [done] and retires remaining workers
    const completed = completeSwarmRun(resolved, {
      summary: 'Final unified recommendation.',
      now: 1500,
    });
    expect(completed.status).toBe('completed');
    expect(completed.board.at(-1)?.markers).toEqual(['done']);
    expect(completed.members.find((m) => m.name === 'coordinator')?.status).toBe('done');
    expect(completed.members.find((m) => m.name === 'builder')?.status).toBe('stopped');

    // Settled runs reject stray worker posts while allowing coordinator/user follow-up reactivation
    expectSwarmError(
      () => postSwarmMessage(completed, { author: 'builder', text: 'Late worker post' }),
      'SWARM_NOT_ACTIVE',
    );
    expect(stopSwarmRun(completed)).toBe(completed);

    // Explicit resumeSwarmRun and follow-up posts/spawns reactivate the conversation Swarm
    // without reviving permanently stopped workers and while preserving monotonic nextSeq
    const resumed = resumeSwarmRun(completed, {
      goal: 'Round 2 follow-up',
      now: 1600,
    });
    expect(resumed.status).toBe('active');
    expect(resumed.endedAt).toBeUndefined();
    expect(resumed.summary).toBeUndefined();
    expect(resumed.goal).toBe('Round 2 follow-up');
    expect(resumed.nextSeq).toBe(completed.nextSeq);
    expect(resumed.members.find((m) => m.name === 'coordinator')?.status).toBe('working');
    expect(resumed.members.find((m) => m.name === 'builder')?.status).toBe('stopped');

    // Follow-up post directly on a completed run reactivates cleanly and wakes intact done workers
    let reusable = createSwarmRun({
      id: 'swarm-reusable',
      parentSessionId: 'session-1',
      title: 'Reusable',
      goal: 'Round 1',
      now: 1000,
    });
    reusable = spawnSwarmWorkers(reusable, { name: 'analyst', brief: 'Analyze', now: 1100 }).run;
    reusable = spawnSwarmWorkers(reusable, { name: 'helper', brief: 'Stand by', now: 1120 }).run;
    reusable = spawnSwarmWorkers(reusable, {
      name: 'paused',
      brief: 'Wait approval',
      now: 1130,
    }).run;
    reusable = transitionMemberStatus(reusable, 'helper', 'waiting', { now: 1150 });
    reusable = registerSwarmDecision(reusable, {
      id: 'dec-paused',
      memberName: 'paused',
      kind: 'question',
      title: 'Need clarification',
      now: 1160,
    });
    reusable = postSwarmMessage(reusable, {
      author: 'analyst',
      text: '@coordinator [done] Round 1 complete.',
      now: 1200,
    }).run;
    const settledReusable = completeSwarmRun(reusable, { summary: 'Round 1 done', now: 1300 });
    expect(settledReusable.members.find((m) => m.name === 'analyst')?.status).toBe('done');
    expect(settledReusable.members.find((m) => m.name === 'helper')?.status).toBe('waiting');
    expect(settledReusable.members.find((m) => m.name === 'paused')?.status).toBe('stopped');

    const followUp = postSwarmMessage(settledReusable, {
      author: USER_ACTOR_NAME,
      text: '@analyst @helper @paused Check one more angle',
      now: 1400,
    });
    expect(followUp.run.status).toBe('active');
    expect(followUp.message.seq).toBe(settledReusable.nextSeq);
    expect(followUp.wakeTargets).toEqual(['analyst', 'helper']);
    expect(followUp.run.members.find((m) => m.name === 'analyst')?.status).toBe('working');
    expect(followUp.run.members.find((m) => m.name === 'helper')?.status).toBe('working');
    expect(followUp.run.members.find((m) => m.name === 'paused')?.status).toBe('stopped');

    // Coordinator follow-up spawn directly on a completed run also reactivates cleanly
    const spawnedAfterComplete = spawnSwarmWorkers(settledReusable, {
      name: 'reviewer',
      brief: 'Review round 2',
      now: 1500,
    });
    expect(spawnedAfterComplete.run.status).toBe('active');
    expect(spawnedAfterComplete.spawned.map((m) => m.name)).toEqual(['reviewer']);
    expect(spawnedAfterComplete.run.nextSeq).toBe(settledReusable.nextSeq + 1);
  });
});

describe('templates & selectors', () => {
  test('builds launch drafts and coordinator prompts for all 3 built-in templates', () => {
    expect(SWARM_TEMPLATES).toHaveLength(3);

    for (const template of SWARM_TEMPLATES) {
      expect(getSwarmTemplate(template.id)).toBe(template);
      const draft = buildSwarmLaunchDraft(template.id, 'Compare SQLite vs WatermelonDB');
      expect(draft.workers.length).toBeGreaterThanOrEqual(2);
      const prompt = buildSwarmCoordinatorPrompt(draft);
      expect(prompt).toContain(template.id);
      expect(prompt).toContain('swarm_create');
      expect(prompt).toContain('swarm_spawn');
      expect(prompt).toContain('Compare SQLite vs WatermelonDB');
    }
  });

  test('projects capsule, overview, roster, and filtered board views', () => {
    let run = createSwarmRun({
      id: 'swarm-1',
      parentSessionId: 'session-1',
      title: 'Projection Test',
      goal: 'Validate UI selectors',
      now: 1000,
    });
    run = spawnSwarmWorkers(run, {
      name: 'worker',
      brief: 'Do slice',
      n: 2,
      now: 1100,
    }).run;
    run = postSwarmMessage(run, {
      author: 'worker-1',
      text: '@coordinator [done] Slice 1 finished.',
      now: 1200,
    }).run;
    run = registerSwarmDecision(run, {
      id: 'dec-2',
      memberName: 'worker-2',
      kind: 'question',
      title: 'Clarify format',
      sessionId: 'child-2',
      now: 1300,
    });

    const capsule = selectSwarmCapsule(run);
    expect(capsule.totalWorkers).toBe(2);
    expect(capsule.doneCount).toBe(1);
    expect(capsule.blockedCount).toBe(1);
    expect(capsule.progressRatio).toBe(0.5);
    expect(capsule.pendingDecisionCount).toBe(1);
    expect(capsule.leadingDecision?.memberName).toBe('worker-2');

    const overview = selectSwarmOverview(run);
    expect(overview.completedWorkers).toBe(1);
    expect(overview.blockedWorkers).toBe(1);
    expect(overview.totalMessages).toBe(3);

    const roster = selectSwarmRoster(run);
    expect(roster[0]?.member.name).toBe('coordinator');
    expect(roster[1]?.member.name).toBe('worker-2'); // blocked sorts before done
    expect(roster[1]?.pendingDecisionCount).toBe(1);
    expect(roster[1]?.canStop).toBe(true);
    expect(roster[2]?.member.name).toBe('worker-1');
    expect(roster[2]?.canStop).toBe(false);

    expect(selectSwarmBoard(run, { marker: 'done' })).toHaveLength(1);
    expect(selectSwarmBoard(run, { author: 'worker-1' })).toHaveLength(1);
  });
});
