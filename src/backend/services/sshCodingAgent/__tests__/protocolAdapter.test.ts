import {
  buildEngineTurnArgv,
  buildEngineTurnShellCommand,
  listEngineSummaries,
  mapPermissionModeToEngineFlags,
  mapReasoningEffortToEngineFlags,
} from '../engineCatalog';
import {
  applyNormalizedEnvelope,
  computeUnifiedDiffStats,
  createInitialSessionProjection,
  normalizeEngineLine,
} from '../protocolAdapter';

describe('engineCatalog mappings', () => {
  it('maps normalized permission modes onto engine-specific CLI flags', () => {
    for (const engine of listEngineSummaries()) {
      expect(engine.capabilities.steer).toBe(false);
      expect(engine.capabilities.approvals).toBe(engine.id === 'acp');
      if (engine.id !== 'acp') expect(engine.capabilities.permissionModes).not.toContain('ask');
    }
    expect(mapPermissionModeToEngineFlags('claude-code', 'auto-edit')).toEqual([
      '--permission-mode',
      'acceptEdits',
    ]);
    expect(mapPermissionModeToEngineFlags('claude-code', 'read-only')).toEqual([
      '--permission-mode',
      'plan',
      '--disallowedTools',
      'Edit,Write,Bash',
    ]);

    expect(() => mapPermissionModeToEngineFlags('codex', 'ask')).toThrow();
    expect(mapPermissionModeToEngineFlags('codex', 'auto-edit')).toEqual([
      '--sandbox',
      'workspace-write',
      '-c',
      'approval_policy="never"',
    ]);
    expect(mapPermissionModeToEngineFlags('codex', 'read-only')).toEqual([
      '--sandbox',
      'read-only',
      '-c',
      'approval_policy="never"',
    ]);
    const resumed = buildEngineTurnArgv({
      engineId: 'codex',
      prompt: 'Continue',
      externalSessionId: 'thread_1',
      permissionMode: 'read-only',
    });
    expect(resumed.indexOf('--sandbox')).toBeLessThan(resumed.indexOf('resume'));
    expect(resumed).not.toContain('--ask-for-approval');

    expect(mapPermissionModeToEngineFlags('gemini-cli', 'auto-edit')).toEqual([
      '--approval-mode',
      'auto_edit',
    ]);
    expect(() => mapPermissionModeToEngineFlags('opencode', 'plan')).toThrow();
    for (const mode of ['read-only', 'auto-edit'] as const) {
      const argv = buildEngineTurnArgv({
        engineId: 'opencode',
        prompt: 'Run',
        permissionMode: mode,
      });
      expect(argv).not.toContain('--permission');
      expect(argv[0]).toBe('env');
      expect(JSON.parse(argv[1].slice('OPENCODE_PERMISSION='.length))).toMatchObject({
        '*': 'deny',
        bash: 'deny',
        task: 'deny',
        external_directory: 'deny',
        edit: mode === 'auto-edit' ? 'allow' : 'deny',
      });
    }
    expect(mapPermissionModeToEngineFlags('qwen-code', 'auto-edit')).toEqual([
      '--approval-mode',
      'auto-edit',
    ]);
    expect(mapPermissionModeToEngineFlags('acp', 'ask')).toEqual([]);
  });

  it('maps reasoning effort onto Claude Code and Codex CLI flags', () => {
    expect(mapReasoningEffortToEngineFlags('claude-code', 'max')).toEqual(['--effort', 'max']);
    expect(mapReasoningEffortToEngineFlags('codex', 'max')).toEqual([
      '-c',
      'model_reasoning_effort=xhigh',
    ]);
    expect(mapReasoningEffortToEngineFlags('codex', 'high')).toEqual([
      '-c',
      'model_reasoning_effort=high',
    ]);
    expect(mapReasoningEffortToEngineFlags('gemini-cli', 'high')).toEqual([]);
  });

  it('builds safe argv and shell fragments while rejecting untrusted flag-like session IDs', () => {
    const argv = buildEngineTurnArgv({
      engineId: 'claude-code',
      prompt: 'Fix lint errors',
      permissionMode: 'auto-edit',
      reasoningEffort: 'high',
      externalSessionId: 'sess_123',
      binaryPath: '/usr/local/bin/claude',
    });
    expect(argv).toEqual([
      '/usr/local/bin/claude',
      '-p',
      'Fix lint errors',
      '--output-format',
      'stream-json',
      '--verbose',
      '--resume',
      'sess_123',
      '--permission-mode',
      'acceptEdits',
      '--effort',
      'high',
    ]);

    const shellCmd = buildEngineTurnShellCommand({
      engineId: 'codex',
      permissionMode: 'read-only',
      reasoningEffort: 'medium',
      externalSessionId: 'thread_99',
    });
    expect(shellCmd).toContain("'-c' 'model_reasoning_effort=medium'");
    expect(shellCmd.endsWith(`'--' "$PROMPT"`)).toBe(true);

    const codexDashArgv = buildEngineTurnArgv({
      engineId: 'codex',
      prompt: '--sandbox danger-full-access',
      permissionMode: 'read-only',
    });
    expect(codexDashArgv.slice(-2)).toEqual(['--', '--sandbox danger-full-access']);

    const opencodeDashArgv = buildEngineTurnArgv({
      engineId: 'opencode',
      prompt: '- fix bug in parser',
      permissionMode: 'read-only',
    });
    expect(opencodeDashArgv.slice(-2)).toEqual(['--', '- fix bug in parser']);

    expect(() =>
      buildEngineTurnArgv({
        engineId: 'claude-code',
        prompt: 'hello',
        permissionMode: 'read-only',
        externalSessionId: '--dangerously-skip-permissions',
      }),
    ).toThrow(/external session ID/i);
  });
});

describe('protocolAdapter', () => {
  const ts = '2026-12-17T10:00:00.000Z';

  it('normalizes ACP JSON-RPC 2.0 streaming chunks, tool diffs, slash catalogs, and permission requests', () => {
    expect(
      normalizeEngineLine(
        'acp',
        JSON.stringify({
          jsonrpc: '2.0',
          id: 'session/new',
          result: { sessionId: 'engine-session' },
        }),
        1,
        ts,
      )?.event,
    ).toMatchObject({ type: 'session.started', externalSessionId: 'engine-session' });
    const text = normalizeEngineLine(
      'acp',
      JSON.stringify({
        jsonrpc: '2.0',
        method: 'session/update',
        params: {
          update: {
            sessionUpdate: 'agent_message_chunk',
            content: { type: 'text', text: 'Inspecting repository...' },
          },
        },
      }),
      1,
      ts,
    );
    expect(text?.event).toEqual({ type: 'text.delta', delta: 'Inspecting repository...' });

    const thought = normalizeEngineLine(
      'acp',
      JSON.stringify({
        jsonrpc: '2.0',
        method: 'session/update',
        params: {
          update: {
            sessionUpdate: 'agent_thought_chunk',
            content: { type: 'text', text: 'Check package exports first' },
          },
        },
      }),
      2,
      ts,
    );
    expect(thought?.event).toEqual({
      type: 'reasoning.delta',
      delta: 'Check package exports first',
    });

    const toolUpdate = normalizeEngineLine(
      'acp',
      JSON.stringify({
        jsonrpc: '2.0',
        method: 'session/update',
        params: {
          update: {
            sessionUpdate: 'tool_call_update',
            toolCallId: 'tc_1',
            status: 'completed',
            content: [
              {
                type: 'diff',
                path: 'src/index.ts',
                oldText: 'export const v = 1;',
                newText: 'export const v = 2;\nexport const ready = true;',
              },
            ],
          },
        },
      }),
      3,
      ts,
    );
    expect(toolUpdate?.event.type).toBe('tool.result');
    if (toolUpdate?.event.type === 'tool.result') {
      expect(toolUpdate.event.diff?.path).toBe('src/index.ts');
      expect(toolUpdate.event.diff?.additions).toBe(2);
      expect(toolUpdate.event.diff?.deletions).toBe(1);
    }

    const commands = normalizeEngineLine(
      'acp',
      JSON.stringify({
        jsonrpc: '2.0',
        method: 'session/update',
        params: {
          update: {
            sessionUpdate: 'available_commands_update',
            availableCommands: [
              { name: 'compact', description: 'Compact context' },
              { name: '/deploy', description: 'Deploy preview', input: { hint: '<env>' } },
            ],
          },
        },
      }),
      4,
      ts,
    );
    expect(commands?.event).toEqual({
      type: 'slash.catalog',
      commands: [
        { name: '/compact', description: 'Compact context', supportsInSession: false },
        {
          name: '/deploy',
          description: 'Deploy preview',
          argumentHint: '<env>',
          supportsInSession: false,
        },
      ],
    });

    const permission = normalizeEngineLine(
      'acp',
      JSON.stringify({
        jsonrpc: '2.0',
        id: 'perm_7',
        method: 'session/request_permission',
        params: {
          toolCall: {
            title: 'Run pnpm test',
            kind: 'bash',
            rawInput: { command: 'pnpm test' },
          },
        },
      }),
      5,
      ts,
    );
    expect(permission?.event.type).toBe('interaction.request');
    if (permission?.event.type === 'interaction.request') {
      expect(permission.event.interaction.id).toBe('perm_7');
      expect(permission.event.interaction.kind).toBe('approval');
    }
  });

  it('normalizes Claude Code stream-json events with Edit diff synthesis and no interactive controls', () => {
    const init = normalizeEngineLine(
      'claude-code',
      JSON.stringify({
        type: 'system',
        subtype: 'init',
        session_id: 'claude_sess_9',
        model: 'claude-sonnet-4-5',
        cwd: '/repo',
      }),
      1,
      ts,
    );
    expect(init?.event).toEqual({
      type: 'session.started',
      sessionId: 'claude_sess_9',
      engineId: 'claude-code',
      externalSessionId: 'claude_sess_9',
      modelName: 'claude-sonnet-4-5',
      workingDirectory: '/repo',
    });

    const editTool = normalizeEngineLine(
      'claude-code',
      JSON.stringify({
        type: 'assistant',
        message: {
          content: [
            {
              type: 'tool_use',
              id: 'toolu_1',
              name: 'Edit',
              input: {
                file_path: 'src/app.ts',
                old_string: 'const a = 1;',
                new_string: 'const a = 2;',
              },
            },
          ],
        },
      }),
      2,
      ts,
    );
    expect(editTool?.event.type).toBe('tool.start');
    if (editTool?.event.type === 'tool.start') {
      expect(editTool.event.tool.name).toBe('Edit');
      expect(editTool.event.tool.diff?.path).toBe('src/app.ts');
      expect(editTool.event.tool.diff?.additions).toBe(1);
      expect(editTool.event.tool.diff?.deletions).toBe(1);
    }

    const questionReq = normalizeEngineLine(
      'claude-code',
      JSON.stringify({
        type: 'control_request',
        request_id: 'q_1',
        request: {
          title: 'Choose package manager',
          questions: [
            {
              id: 'pm',
              question: 'Which package manager should I use?',
              options: ['pnpm', 'npm'],
            },
          ],
        },
      }),
      3,
      ts,
    );
    expect(questionReq).toBeNull();

    const multiBlock = normalizeEngineLine(
      'claude-code',
      JSON.stringify({
        type: 'assistant',
        message: {
          content: [
            { type: 'thinking', thinking: 'Plan the edit' },
            { type: 'text', text: 'Applying edit now.' },
            {
              type: 'tool_use',
              id: 'toolu_multi',
              name: 'Bash',
              input: { command: 'pnpm typecheck' },
            },
            { type: 'text', text: 'Done.' },
          ],
        },
      }),
      4,
      ts,
    );
    expect(multiBlock?.event.type).toBe('batch');
    let projection = createInitialSessionProjection({
      sessionId: 'ca_multi',
      engineId: 'claude-code',
      workingDirectory: '/repo',
      permissionMode: 'read-only',
    });
    projection = applyNormalizedEnvelope(projection, multiBlock!);
    expect(projection.messages).toHaveLength(1);
    expect(projection.messages[0].parts.map((part) => part.type)).toEqual([
      'reasoning',
      'text',
      'tool',
      'text',
    ]);
    const partIds = projection.messages[0].parts.map((part) => part.id);
    expect(new Set(partIds).size).toBe(partIds.length);
    expect(projection.messages[0].tools).toHaveLength(1);
    expect(projection.messages[0].tools[0].id).toBe('toolu_multi');
  });

  it('normalizes Codex, Gemini CLI, OpenCode, and Qwen Code streams', () => {
    const codexThread = normalizeEngineLine(
      'codex',
      JSON.stringify({ type: 'thread.started', thread_id: 'th_123' }),
      1,
      ts,
    );
    expect(codexThread?.event).toMatchObject({
      type: 'session.started',
      engineId: 'codex',
      externalSessionId: 'th_123',
    });

    const codexDiff = normalizeEngineLine(
      'codex',
      JSON.stringify({
        type: 'item.completed',
        item: {
          id: 'fc_1',
          type: 'file_change',
          changes: [
            {
              path: 'README.md',
              kind: 'modify',
              diff: '--- a/README.md\n+++ b/README.md\n@@ -1,1 +1,2 @@\n-old\n+new\n+more',
            },
          ],
        },
      }),
      2,
      ts,
    );
    expect(codexDiff?.event.type).toBe('file.diff');
    if (codexDiff?.event.type === 'file.diff') {
      expect(codexDiff.event.diff.additions).toBe(2);
      expect(codexDiff.event.diff.deletions).toBe(1);
    }

    const geminiText = normalizeEngineLine(
      'gemini-cli',
      JSON.stringify({ type: 'message', role: 'assistant', content: 'Ready.' }),
      3,
      ts,
    );
    expect(geminiText?.event).toEqual({ type: 'text.delta', delta: 'Ready.' });

    const opencodePerm = normalizeEngineLine(
      'opencode',
      JSON.stringify({ type: 'permission', id: 'op_1', tool: 'bash', title: 'Run git diff' }),
      4,
      ts,
    );
    expect(opencodePerm).toBeNull();

    let openCode = createInitialSessionProjection({
      sessionId: 'local',
      engineId: 'opencode',
      workingDirectory: '.',
      permissionMode: 'read-only',
    });
    for (const [index, entry] of [
      { type: 'text', part: { text: 'Remote answer' } },
      {
        type: 'tool_use',
        part: { callID: 'call1', tool: 'read', state: { status: 'completed', output: 'ok' } },
      },
      { type: 'step_finish', part: { reason: 'tool-calls' } },
    ].entries()) {
      const event = normalizeEngineLine(
        'opencode',
        JSON.stringify({ ...entry, sessionID: 'ses_1' }),
        index + 1,
        ts,
      );
      openCode = applyNormalizedEnvelope(openCode, event!);
    }
    expect(openCode.externalSessionId).toBe('ses_1');
    expect(openCode.state).toBe('running');
    expect(openCode.messages[0].parts[0]).toMatchObject({ text: 'Remote answer' });
    expect(openCode.messages[0].tools[0]).toMatchObject({
      id: 'call1',
      name: 'read',
      state: 'completed',
    });

    const qwenFinish = normalizeEngineLine(
      'qwen-code',
      JSON.stringify({
        type: 'result',
        model: 'qwen3-coder',
        usage: { input_tokens: 10, output_tokens: 5 },
      }),
      5,
      ts,
    );
    expect(qwenFinish?.event).toEqual({
      type: 'turn.completed',
      modelName: 'qwen3-coder',
      usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 },
    });
  });

  it('applies envelopes monotonically so replayed cursors never duplicate text or tools', () => {
    let projection = createInitialSessionProjection({
      sessionId: 'ca_1',
      engineId: 'acp',
      workingDirectory: '/repo',
      permissionMode: 'ask',
    });

    const seq1 = {
      seq: 1,
      timestamp: ts,
      event: { type: 'turn.started' as const, turnId: 't1', userPrompt: 'Hi' },
    };
    const seq2 = { seq: 2, timestamp: ts, event: { type: 'text.delta' as const, delta: 'Hello ' } };
    const seq3 = { seq: 3, timestamp: ts, event: { type: 'text.delta' as const, delta: 'world' } };
    const seq4 = {
      seq: 4,
      timestamp: ts,
      event: {
        type: 'interaction.request' as const,
        interaction: {
          id: 'appr_1',
          kind: 'approval' as const,
          title: 'Run tests',
          createdAt: ts,
        },
      },
    };
    const seq5 = {
      seq: 5,
      timestamp: ts,
      event: {
        type: 'interaction.resolved' as const,
        interactionId: 'appr_1',
        outcome: 'approved' as const,
      },
    };
    const seq6 = {
      seq: 6,
      timestamp: ts,
      event: { type: 'turn.completed' as const, turnId: 't1' },
    };

    projection = applyNormalizedEnvelope(projection, seq1);
    projection = applyNormalizedEnvelope(projection, seq2);
    // Replay seq2 after reconnect — must be a no-op
    projection = applyNormalizedEnvelope(projection, seq2);
    projection = applyNormalizedEnvelope(projection, seq3);
    projection = applyNormalizedEnvelope(projection, seq4);
    expect(projection.state).toBe('awaiting-approval');
    expect(projection.pendingInteractions).toHaveLength(1);

    projection = applyNormalizedEnvelope(projection, seq5);
    expect(projection.state).toBe('running');
    expect(projection.pendingInteractions).toHaveLength(0);

    projection = applyNormalizedEnvelope(projection, seq6);
    expect(projection.state).toBe('idle');
    expect(projection.lastSeq).toBe(6);
    expect(projection.messages).toHaveLength(2);
    expect(projection.messages[1].parts).toEqual([
      expect.objectContaining({ type: 'text', text: 'Hello world', state: 'done' }),
    ]);
  });

  it('computes unified diff addition and deletion counts ignoring headers', () => {
    const stats = computeUnifiedDiffStats(
      ['--- a/file.ts', '+++ b/file.ts', '@@ -1,2 +1,3 @@', ' keep', '-old', '+new1', '+new2'].join(
        '\n',
      ),
    );
    expect(stats).toEqual({ additions: 2, deletions: 1 });
  });
});
