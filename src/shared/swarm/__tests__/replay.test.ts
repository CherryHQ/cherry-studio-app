import {
  buildSwarmReplayTimeline,
  completeSwarmRun,
  COORDINATOR_MEMBER_NAME,
  createSwarmRun,
  DEFAULT_REPLAY_BUCKET_COUNT,
  postSwarmMessage,
  reconstructSwarmSnapshotAt,
  registerSwarmDecision,
  resolveSwarmDecision,
  selectSwarmAuditReport,
  spawnSwarmWorkers,
  stopSwarmRun,
  stopSwarmMember,
} from '../index';

describe('swarm replay & audit engine', () => {
  test('handles empty run with zero messages cleanly', () => {
    const run = createSwarmRun({
      id: 'swarm-empty',
      parentSessionId: 'session-1',
      title: 'Empty Run',
      goal: 'Plan research',
      now: 1000,
    });

    const timeline = buildSwarmReplayTimeline(run);
    expect(timeline.totalSeq).toBe(0);
    expect(timeline.events).toEqual([]);
    expect(timeline.milestones).toEqual([]);
    expect(timeline.densityBuckets).toHaveLength(DEFAULT_REPLAY_BUCKET_COUNT);
    expect(timeline.densityBuckets.every((bucket) => bucket === 0)).toBe(true);

    const live = reconstructSwarmSnapshotAt(run, null);
    expect(live.mode).toBe('live');
    expect(live.atSeq).toBe(0);
    expect(live.maxSeq).toBe(0);
    expect(live.activeDelivery).toBeUndefined();
    expect(live.visibleMessages).toEqual([]);
    expect(live.members).toHaveLength(1);
    expect(live.members[0]?.isSpotlight).toBe(true);

    const audit = selectSwarmAuditReport(run);
    expect(audit.goal).toBe('Plan research');
    expect(audit.totalMessages).toBe(0);
    expect(audit.decisions).toEqual([]);
    expect(audit.deliverables).toEqual([]);
  });

  test('reconstructs scrubbing backwards/forwards, delivery edges, and single spotlight invariant', () => {
    let run = createSwarmRun({
      id: 'swarm-1',
      parentSessionId: 'session-1',
      title: 'Red/Blue Review',
      goal: 'Design and verify auth flow',
      now: 1000,
    });

    run = spawnSwarmWorkers(run, {
      name: 'builder',
      brief: 'Draft auth implementation',
      now: 1100,
    }).run; // seq 1
    run = spawnSwarmWorkers(run, {
      name: 'reviewer',
      brief: 'Audit auth edge cases',
      now: 1150,
    }).run; // seq 2
    run = registerSwarmDecision(run, {
      id: 'dec-1',
      memberName: 'builder',
      kind: 'approval',
      title: 'Approve write_file',
      sessionId: 'child-builder',
      now: 1200,
    });
    run = resolveSwarmDecision(run, {
      decisionId: 'dec-1',
      status: 'resolved',
      now: 1250,
    });
    run = postSwarmMessage(run, {
      author: 'builder',
      text: '@reviewer [done] Drafted auth middleware.',
      artifacts: [
        {
          id: 'art-auth',
          label: 'auth-middleware.ts',
          summary: 'JWT verification middleware',
          producedBy: 'builder',
          createdAt: 1300,
        },
      ],
      now: 1300,
    }).run; // seq 3
    run = postSwarmMessage(run, {
      author: 'reviewer',
      text: '@coordinator [done] Verified zero token leaks.',
      now: 1400,
    }).run; // seq 4
    run = completeSwarmRun(run, {
      summary: 'Auth middleware implemented and audited.',
      now: 1500,
    }); // seq 5

    const timeline = buildSwarmReplayTimeline(run, 44);
    expect(timeline.totalSeq).toBe(5);
    expect(timeline.densityBuckets).toHaveLength(44);
    expect(Math.max(...timeline.densityBuckets)).toBe(1);
    expect(timeline.events.map((event) => event.kind)).toEqual([
      'brief',
      'brief',
      'decision_requested',
      'decision_resolved',
      'handoff',
      'handoff',
      'completed',
    ]);
    expect(timeline.milestones.length).toBeGreaterThanOrEqual(5);

    // Scrub to seq 1: only builder brief visible, coordinator -> builder delivery
    const atSeq1 = reconstructSwarmSnapshotAt(run, 1);
    expect(atSeq1.mode).toBe('replay');
    expect(atSeq1.atSeq).toBe(1);
    expect(atSeq1.visibleMessages.map((m) => m.seq)).toEqual([1]);
    expect(atSeq1.activeDelivery).toEqual({
      from: COORDINATOR_MEMBER_NAME,
      to: ['builder'],
      summary: 'Draft auth implementation',
      seq: 1,
    });
    expect(atSeq1.members.find((m) => m.name === 'coordinator')?.isSender).toBe(true);
    expect(atSeq1.members.find((m) => m.name === 'builder')?.isRecipient).toBe(true);
    expect(atSeq1.members.find((m) => m.name === 'builder')?.status).toBe('working');
    expect(atSeq1.members.find((m) => m.name === 'reviewer')?.status).toBe('waiting');
    expect(atSeq1.members.filter((m) => m.isSpotlight)).toHaveLength(1);

    // Scrub forward to seq 3: builder -> reviewer handoff, builder is done
    const atSeq3 = reconstructSwarmSnapshotAt(run, 3);
    expect(atSeq3.mode).toBe('replay');
    expect(atSeq3.activeDelivery?.from).toBe('builder');
    expect(atSeq3.activeDelivery?.to).toEqual(['reviewer']);
    expect(atSeq3.members.find((m) => m.name === 'builder')?.status).toBe('done');
    expect(atSeq3.members.find((m) => m.name === 'builder')?.progressRatio).toBe(1);
    expect(atSeq3.members.filter((m) => m.isSpotlight)).toHaveLength(1);

    // Scrub backwards from seq 3 to seq 2: decision requested/resolved anchored at seq 2
    const atSeq2 = reconstructSwarmSnapshotAt(run, 2);
    expect(atSeq2.mode).toBe('replay');
    expect(atSeq2.visibleMessages.map((m) => m.seq)).toEqual([1, 2]);
    expect(atSeq2.members.filter((m) => m.isSpotlight)).toHaveLength(1);

    // Live head (`null`) on completed run: Rest = Silent (0 spotlights)
    const live = reconstructSwarmSnapshotAt(run, null);
    expect(live.mode).toBe('live');
    expect(live.atSeq).toBe(5);
    expect(live.visibleMessages).toHaveLength(5);
    expect(live.pendingDecisions).toEqual([]);
    expect(live.members.filter((m) => m.isSpotlight)).toHaveLength(0);

    // Audit ledger covers member summaries, full decision history, and deliverables
    const audit = selectSwarmAuditReport(run);
    expect(audit.status).toBe('completed');
    expect(audit.totalMessages).toBe(5);
    expect(audit.decisions).toHaveLength(1);
    expect(audit.decisions[0]?.status).toBe('resolved');
    expect(audit.memberSummaries.find((m) => m.name === 'builder')).toEqual({
      name: 'builder',
      role: 'worker',
      status: 'done',
      messageCount: 1,
      doneCount: 1,
      blockedCount: 0,
    });
    expect(audit.deliverables.map((d) => d.title)).toContain('auth-middleware.ts');
    expect(audit.deliverables.some((d) => d.author === 'reviewer')).toBe(true);
    expect(audit.deliverables.some((d) => d.author === 'coordinator')).toBe(true);
  });

  test('prioritizes decision-blocked member as single live spotlight and records stopped terminal event', () => {
    let run = createSwarmRun({
      id: 'swarm-blocked',
      parentSessionId: 'session-1',
      title: 'Blocked Test',
      goal: 'Check spotlight priority',
      now: 1000,
    });
    run = spawnSwarmWorkers(run, {
      name: 'worker',
      brief: 'Work',
      n: 2,
      now: 1100,
    }).run;
    run = registerSwarmDecision(run, {
      id: 'dec-w2',
      memberName: 'worker-2',
      kind: 'question',
      title: 'Choose API format',
      now: 1200,
    });

    const liveBlocked = reconstructSwarmSnapshotAt(run, null);
    expect(liveBlocked.pendingDecisions).toHaveLength(1);
    expect(liveBlocked.members.filter((m) => m.isSpotlight).map((m) => m.name)).toEqual([
      'worker-2',
    ]);

    const stopped = stopSwarmRun(run, { reason: 'Stopped by user', now: 1300 });
    const timeline = buildSwarmReplayTimeline(stopped);
    expect(timeline.events.at(-1)?.kind).toBe('stopped');
    expect(selectSwarmAuditReport(stopped).decisions[0]?.status).toBe('cancelled');
  });

  test('keeps activeEvent and pendingDecisions consistent when scrubbing to a decision-anchored seq', () => {
    let run = createSwarmRun({
      id: 'swarm-anchor',
      parentSessionId: 'session-1',
      title: 'Anchor Test',
      goal: 'Verify cutoff timestamp consistency',
      now: 1000,
    });
    run = spawnSwarmWorkers(run, { name: 'builder', brief: 'Build', now: 1100 }).run; // seq 1
    run = registerSwarmDecision(run, {
      id: 'dec-anchor',
      memberName: 'builder',
      kind: 'approval',
      title: 'Approve command',
      now: 1150,
    });
    run = postSwarmMessage(run, {
      author: 'coordinator',
      text: '@builder Hold until approved',
      now: 1300,
    }).run; // seq 2

    const atSeq1 = reconstructSwarmSnapshotAt(run, 1);
    expect(atSeq1.mode).toBe('replay');
    expect(atSeq1.activeEvent?.kind).toBe('decision_requested');
    expect(atSeq1.pendingDecisions.map((d) => d.id)).toEqual(['dec-anchor']);
    expect(atSeq1.members.find((m) => m.name === 'builder')?.status).toBe('blocked');
  });

  test('keeps completion, resume and permanent stops across rounds and clamps discarded history', () => {
    let run = createSwarmRun({
      id: 'rounds',
      parentSessionId: 'parent',
      title: 'Audit',
      goal: 'Review',
      maxBoardHistory: 20,
    });
    run = spawnSwarmWorkers(run, { name: 'lead', brief: 'Review' }).run;
    run = postSwarmMessage(run, { author: 'lead', text: '[done]' }).run;
    run = completeSwarmRun(run, { summary: 'First round' }); // #3
    run = postSwarmMessage(run, { author: 'user', text: '@all next round' }).run;
    run = stopSwarmMember(run, {
      actor: { role: 'user', sessionId: 'parent' },
      target: 'lead',
    }).run;
    run = postSwarmMessage(run, { author: 'user', text: '@lead update' }).run;
    const timeline = buildSwarmReplayTimeline(run);
    expect(reconstructSwarmSnapshotAt(run, 3, timeline).activeEvent?.kind).toBe('completed');
    expect(reconstructSwarmSnapshotAt(run, 3, timeline).status).toBe('completed');
    expect(reconstructSwarmSnapshotAt(run, 4, timeline).status).toBe('active');
    expect(reconstructSwarmSnapshotAt(run, 3, timeline).members[0]?.status).toBe('done');
    expect(timeline.events.map((event) => event.kind)).toEqual(
      expect.arrayContaining(['resumed', 'member_stopped']),
    );
    expect(
      reconstructSwarmSnapshotAt(run, 4, timeline).members.map((member) => member.status),
    ).toEqual(['working', 'stopped']);
    for (let i = 0; i < 25; i++) run = postSwarmMessage(run, { author: 'user', text: 'More' }).run;
    expect(reconstructSwarmSnapshotAt(run, 0).atSeq).toBe(run.board[0]?.seq);
    expect(reconstructSwarmSnapshotAt(run, 0).members[1]?.status).toBe('stopped');
  });
});
