import { formatForLocale } from '@/frontend/i18n/format';
import { approvalRows, isApplicationTool } from '@/frontend/utils/applicationToolPresentation';
import type { InteractionForm } from '@/shared/contracts/interaction';

import type { PendingToolApproval } from '../../ToolApprovalContent';
import {
  extractDockPreview,
  formatCollapsedToolApprovalTitle,
  formatToolApprovalTitle,
  isApprovalReasonField,
  isCompactSegmentedSelect,
  isQuestionInteractionForm,
  partitionApprovalActions,
  shouldUseInlineReasonRow,
  summarizeToolApproval,
} from '../dockPresentation';

const identityT = ((key: string, params?: Record<string, unknown>) =>
  params ? `${key}:${JSON.stringify(params)}` : key) as unknown as Parameters<
  typeof summarizeToolApproval
>[1];

test('shows the saved server and action for a no-argument MCP call, including when collapsed', () => {
  const request = {
    approvalId: 'call',
    displayName: 'lookup',
    input: {},
    mcp: { serverId: 's', serverName: 'Work calendar' },
  };
  expect(formatToolApprovalTitle(request, identityT)).toContain('Work calendar');
  expect(formatCollapsedToolApprovalTitle(request, identityT)).toContain('lookup');
});

test('summarizes local diagnostics without showing identifiers or hiding MCP inputs', () => {
  const request = {
    approvalId: 'diagnose',
    displayName: 'Diagnose',
    toolName: 'diagnose_issue',
    input: { message_id: 'failed-turn' },
  };
  expect(summarizeToolApproval(request, identityT)).toMatchObject({
    text: 'chat.tool.approval.diagnose',
    hasDetails: true,
  });
  const external = { ...request, mcp: { serverId: 's', serverName: 'External' } };
  expect(summarizeToolApproval(external, identityT)?.text).toContain('failed-turn');
});

test.each(['enabled', 'disabled', 'removed'] as const)(
  'shows the binding action %s without replacing the detail payload',
  (state) => {
    const request = {
      approvalId: 'bind',
      displayName: 'update',
      toolName: 'agent_set_mcp_binding',
      input: { server_id: 's', state, agent_id: 'current' },
      mcp: { serverId: 's', serverName: 'Calendar', binding: { agentId: 'current', state } },
    };
    const preview = summarizeToolApproval(request, identityT);
    expect(preview).toMatchObject({ text: 'chat.tool.approval.currentAgent', hasDetails: true });
    expect(preview?.title).toContain('Calendar');
    expect(preview?.title).toContain(
      { enabled: 'mcpEnable', disabled: 'mcpDisable', removed: 'mcpRemove' }[state],
    );
  },
);

describe('dockPresentation', () => {
  it('extracts compact preview from code blocks first and falls back to summary text', () => {
    const codeForm: InteractionForm = {
      version: 1,
      formType: 'tool-approval',
      title: 'Run shell',
      actions: [],
      blocks: [
        { kind: 'kv', entries: [{ label: 'cwd', value: '/repo' }] },
        { kind: 'code', text: '  pnpm test --runInBand  ' },
      ],
    };
    expect(extractDockPreview(codeForm)).toEqual({
      kind: 'code',
      text: 'pnpm test --runInBand',
    });

    const markdownForm: InteractionForm = {
      version: 1,
      formType: 'config-change',
      title: 'Update config',
      actions: [],
      blocks: [{ kind: 'markdown', text: '## Remote config diff\nSecond line' }],
    };
    expect(extractDockPreview(markdownForm)).toEqual({
      kind: 'summary',
      text: 'Remote config diff',
    });

    const kvForm: InteractionForm = {
      version: 1,
      formType: 'local-permission',
      title: 'Write file',
      actions: [],
      blocks: [
        { kind: 'kv', title: 'write_file', entries: [{ label: 'path', value: 'src/a.ts' }] },
      ],
    };
    expect(extractDockPreview(kvForm)).toEqual({
      kind: 'summary',
      text: 'write_file · path: src/a.ts',
    });

    expect(
      extractDockPreview({ version: 1, formType: 'tool-approval', title: 'Empty', actions: [] }),
    ).toBeUndefined();
  });

  it('uses inline reason row only for non-question approvals with dismissActionId and sole reason field', () => {
    const approval: InteractionForm = {
      version: 1,
      formType: 'local-permission',
      title: 'Allow?',
      dismissActionId: 'deny',
      actions: [
        { id: 'allow', label: 'Allow', tone: 'primary', submitMode: 'always' },
        { id: 'session', label: 'Session', tone: 'secondary', submitMode: 'always' },
        { id: 'deny', label: 'Deny', tone: 'destructive', submitMode: 'always', isDismiss: true },
      ],
      fields: [{ id: 'reason', label: 'Reason', kind: 'text', collapsible: true }],
    };

    expect(isApprovalReasonField(approval.fields![0])).toBe(true);
    expect(shouldUseInlineReasonRow(approval)).toBe(true);
    expect(partitionApprovalActions(approval, true)).toEqual({
      dismissAction: approval.actions[2],
      stackActions: [approval.actions[0], approval.actions[1]],
    });

    const multiField: InteractionForm = {
      ...approval,
      fields: [
        { id: 'reason', label: 'Reason', kind: 'text' },
        { id: 'scope', label: 'Scope', kind: 'text' },
      ],
    };
    expect(shouldUseInlineReasonRow(multiField)).toBe(false);
    expect(partitionApprovalActions(multiField, false)).toEqual({
      stackActions: multiField.actions,
    });
  });

  it('detects question forms and compact segmented selects accurately', () => {
    const stepperQuestions: InteractionForm = {
      version: 1,
      formType: 'custom-survey',
      title: 'Questions',
      presentation: 'stepper',
      actions: [],
      fields: [
        {
          id: 'q1',
          label: 'Mode?',
          kind: 'select',
          multiple: false,
          options: [
            { label: 'Fast', value: 'fast' },
            { label: 'Safe', value: 'safe' },
          ],
        },
      ],
    };
    expect(isQuestionInteractionForm(stepperQuestions)).toBe(true);
    expect(isCompactSegmentedSelect(stepperQuestions.fields![0])).toBe(true);

    expect(
      isCompactSegmentedSelect({
        id: 'env',
        label: 'Environment',
        kind: 'select',
        multiple: false,
        options: [
          { label: 'Preview', value: 'preview' },
          { label: 'Staging', value: 'staging', description: 'Pre-release' },
        ],
      }),
    ).toBe(false);

    expect(
      isCompactSegmentedSelect({
        id: 'multi',
        label: 'Multi',
        kind: 'select',
        multiple: true,
        options: [
          { label: 'A', value: 'a' },
          { label: 'B', value: 'b' },
        ],
      }),
    ).toBe(false);
  });

  it.each(['browser_open', 'browser_capture'])(
    'leads with the site for %s approval',
    (toolName) => {
      const request = {
        approvalId: 'open',
        displayName: 'Browser',
        toolName,
        input: {
          site: 'https://example.org',
          input: { purpose: 'Read the catalog', url: 'https://example.org/detail?item=1' },
        },
      };
      expect(summarizeToolApproval(request, identityT)).toMatchObject({
        text: 'https://example.org · Read the catalog',
        hasDetails: true,
      });
      expect(formatCollapsedToolApprovalTitle(request, identityT)).toMatch(
        /^https:\/\/example\.org · /,
      );
    },
  );

  it('shows the captured project and quotes literal Linux arguments in manual approval', () => {
    const request = {
      approvalId: 'run',
      displayName: 'Linux',
      toolName: 'run_workspace',
      input: { projectName: 'Game', action: 'run', args: ['node', 'build game.mjs'] },
    };
    expect(
      summarizeToolApproval(
        {
          ...request,
          input: {
            ...request.input,
            destination: 'Search repositories',
            connection: { name: 'github:search_repositories', input: '{"query":"game"}' },
          },
        },
        identityT,
      ),
    ).toMatchObject({
      text: 'Search repositories · github:search_repositories · {"query":"game"}\nnode "build game.mjs"',
    });
    expect(formatCollapsedToolApprovalTitle(request, identityT)).toMatch(/^Game · /);
    expect(summarizeToolApproval(request, identityT)).toMatchObject({
      kind: 'code',
      text: 'node "build game.mjs"',
    });
    expect(
      summarizeToolApproval(
        { ...request, input: { action: 'npm', args: ['is-number@7'] } },
        identityT,
      ),
    ).toMatchObject({ text: 'npm install is-number@7' });
  });

  it('summarizes local and dispatch tool approvals cleanly', () => {
    const commandApproval: PendingToolApproval = {
      approvalId: 'a1',
      displayName: 'Shell',
      toolName: 'bash',
      input: { command: 'pnpm test' },
    };
    expect(summarizeToolApproval(commandApproval, identityT)).toEqual({
      hasDetails: true,
      kind: 'code',
      text: 'pnpm test',
      title: 'Shell',
    });

    const dispatchApproval: PendingToolApproval = {
      approvalId: 'a2',
      displayName: 'Dispatch',
      toolName: 'desktop_dispatch_task',
      input: {
        connectionId: 'conn-1',
        connectionName: 'Mac Studio',
        agentId: 'agent-1',
        agentName: 'Builder',
        workspaceName: 'repo',
        workspace: { kind: 'registered', id: 'w1' },
        title: 'Run CI check',
        text: 'Please run CI check',
        textCharLength: 19,
        attachments: [],
      },
    };
    expect(summarizeToolApproval(dispatchApproval, identityT)).toMatchObject({
      hasDetails: true,
      kind: 'summary',
      text: 'Mac Studio › Builder · Run CI check',
    });

    expect(
      summarizeToolApproval(
        {
          ...dispatchApproval,
          input: {
            ...(dispatchApproval.input as Record<string, unknown>),
            agentId: 'agent-uuid-999',
            agentName: 'agent-uuid-999',
          },
        },
        identityT,
      ),
    ).toMatchObject({
      hasDetails: true,
      kind: 'summary',
      text: 'Mac Studio › desktopDispatch.approval.unverifiedTarget:{"id":"agent-uuid-999"} · Run CI check',
    });

    expect(
      summarizeToolApproval(
        {
          approvalId: 'a2-invalid',
          displayName: 'Dispatch',
          toolName: 'desktop_dispatch_task',
          input: { connection_id: 'conn-raw', agent_id: 'agent-raw', title: '   ' },
        },
        identityT,
      ),
    ).toBeUndefined();

    expect(
      summarizeToolApproval({ approvalId: 'a3', displayName: 'Tool', input: {} }, identityT),
    ).toBeUndefined();

    expect(
      summarizeToolApproval(
        {
          approvalId: 'a4',
          displayName: 'Authorize library file',
          toolName: 'library_authorize_file',
          input: {
            file_id: '00000000-0000-7000-8000-000000000001',
            file_entry_id: '00000000-0000-7000-8000-000000000002',
            revision: 7,
            name: 'quarterly-photo.png',
            scope: 'local_file_processing',
          },
        },
        identityT,
      ),
    ).toEqual({
      hasDetails: true,
      kind: 'summary',
      text: 'quarterly-photo.png · chat.builtinTool.library.authorizeScope',
      title: 'chat.builtinTool.library.authorize',
    });

    expect(
      formatCollapsedToolApprovalTitle(
        {
          approvalId: 'a4',
          displayName: 'Authorize library file',
          toolName: 'library_authorize_file',
          input: {
            file_id: '00000000-0000-7000-8000-000000000001',
            file_entry_id: '00000000-0000-7000-8000-000000000002',
            revision: 7,
            name: 'quarterly-photo.png',
            scope: 'local_file_processing',
          },
        },
        identityT,
      ),
    ).toBe('quarterly-photo.png · chat.builtinTool.library.authorize');

    expect(
      formatCollapsedToolApprovalTitle(
        {
          approvalId: 'a5',
          displayName: 'Authorize library file',
          toolName: 'library_authorize_file',
          input: undefined,
        },
        identityT,
      ),
    ).toBe('chat.builtinTool.library.authorize');

    expect(formatCollapsedToolApprovalTitle(commandApproval, identityT)).toBe('Shell');
  });
});

describe('application approvals', () => {
  const format = formatForLocale('en-US');
  const preview = (name: string, data: Record<string, unknown>) =>
    approvalRows(name, data, identityT, format);
  test('renders only confirmed deltas and keeps unset values distinct from missing data', () => {
    const data = {
      changed: ['theme', 'language', 'haptics', 'font_size_step', 'default_model'],
      unchanged: ['keep_screen_on'],
      from: {
        theme: 'system',
        language: null,
        haptics: false,
        font_size_step: 0,
        default_model: null,
      },
      to: {
        theme: 'light',
        language: 'zh-CN',
        haptics: true,
        font_size_step: 2,
        default_model: 'openai::chat-v1',
        keep_screen_on: false,
      },
    };
    const p = preview('settings_update', data);
    expect(p?.rows.map(({ value }) => value)).toEqual([
      'settings.options.theme.system → settings.options.theme.light',
      'settings.language.system → 简体中文',
      'chat.interactive.off → chat.interactive.on',
      'settings.fontSize.level.standard → settings.fontSize.level.extraLarge',
      'settings.provider.config.notSet → openai / chat-v1',
    ]);
    expect(p?.note).toBe('chat.application.defaultModel');
    expect(preview('settings_update', { ...data, changed: ['unrecognized'] })).toBeUndefined();
    expect(preview('settings_update', { ...data, to: {} })).toBeUndefined();
  });
  test('separates workspace scope and keeps identity details available for same-name folders', () => {
    const data = {
      target_name: 'Writer',
      from: { name: 'Reports', id: 'a' },
      to: { name: 'Reports', id: 'b' },
    };
    expect(preview('workspace_set', { ...data, scope: 'agent_default' })).toMatchObject({
      note: 'chat.application.newSessions',
      details: true,
    });
    expect(preview('workspace_set', { ...data, scope: 'session', to: null })).toMatchObject({
      note: 'chat.application.nextTurn',
      rows: [{ value: 'Writer' }, { value: 'Reports → workspace.none' }],
    });
  });
  test('covers every rename, inheritance, linked tasks, fork detachment and agent restore', () => {
    expect(
      preview('session_rename', {
        items: [
          { from: 'Old', to: 'New' },
          { from: 'A', to: 'B' },
        ],
      })?.rows.map((row) => row.value),
    ).toEqual(['Old → New', 'A → B']);
    expect(
      preview('session_set_model', { session: 'Reports', from: 'example::vision', to: null })
        ?.rows[1]?.value,
    ).toBe('example / vision → remoteAgent.followAgentModel');
    expect(
      preview('session_trash', { title: 'Test', include_owned_tasks: true, detach_forks: true })
        ?.note,
    ).toBe('chat.application.trashForks');
    expect(preview('session_restore', { title: 'Test', restore_agent: 'agent-id' })?.note).toBe(
      'chat.application.restoreAgent',
    );
    expect(preview('session_list', { state: 'trash' })?.rows[0]?.value).toBe('trash.settingsTitle');
  });
  test('gives the search scope, dates and model sharing consequence without surfacing private text', () => {
    const data = {
      scope: 'all_visible_chats',
      query: 'Reports',
      from: '2026-03-12T12:00:00Z',
      through: '2026-03-15T12:00:00Z',
      text: 'secret',
    };
    const p = preview('history_search', data);
    expect(p?.rows.map((row) => row.label)).toEqual([
      'navigation.sessions',
      'navigation.search',
      'aiUsage.timeRange',
    ]);
    expect(p?.rows.at(-1)?.value).toContain('2026');
    expect(p?.note).toBe('chat.application.shareExcerpts');
    expect(JSON.stringify(p)).not.toContain('secret');
    expect(preview('history_read', data)?.note).toBe('chat.application.shareMessages');
  });
  test('keeps the displayed day in the approval time zone after restoring the device', () => {
    const range = { from: '2026-04-04T16:00:00.000Z', through: '2026-04-05T15:59:59.999Z' };
    const dates = (time_zone: string) =>
      preview('history_read', { ...range, time_zone })?.rows.find(
        (row) => row.label === 'aiUsage.timeRange',
      )?.value;
    expect(dates('Asia/Shanghai')).toBe('Apr 5, 2026');
    expect(dates('UTC')).toBe('Apr 4, 2026 – Apr 5, 2026');
  });
  test.each(['history_search', 'history_read'])(
    'shows the inclusive upper date alone for %s without a fabricated start date',
    (name) => {
      const data = { from: new Date(0).toISOString(), through: '2026-03-15T12:00:00Z' };
      const row = preview(name, { ...data, through_only: true })?.rows.find(
        (row) => row.label === 'aiUsage.timeRange',
      );
      expect(row?.value).toContain('2026');
      expect(row?.value).not.toMatch(/1970|1969/);
      expect(preview(name, data)?.rows.some((row) => row.label === 'aiUsage.timeRange')).toBe(
        false,
      );
    },
  );
  test('keeps prompts out of the rows, preserves policy consequences and does not invent old values', () => {
    const p = preview('agent_update', {
      agent_id: 'current',
      expected_updated_at: 'hidden',
      changes: { instructions: 'new prompt', mode: 'minimal', toolApprovalMode: 'auto' },
    });
    expect(p?.note).toBe('agent.toolApproval.mode.auto.description');
    expect(p?.instructions).toBe('new prompt');
    expect(p?.rows.map(({ value }) => value)).toEqual([
      'chat.tool.approval.currentAgent',
      'agent.mode.minimal.label',
      'agent.toolApproval.mode.auto.label',
    ]);
    expect(isApplicationTool('agent_create')).toBe(true);
    expect(isApplicationTool('agent_execute')).toBe(false);
    expect(isApplicationTool('write_file')).toBe(false);
  });
  test('highlights MCP credential reset without rendering URL credentials, headers or version stamps', () => {
    const p = preview('mcp_update_server', {
      server_id: 'id',
      expected_updated_at: 'hidden',
      changes: {
        name: 'New',
        endpointUrl: 'https://user:secret@example.org/?token=private',
        headers: { secret: 'private' },
      },
    });
    expect(p?.note).toBe('chat.application.endpointReset');
    expect(JSON.stringify(p)).not.toMatch(/secret|private|hidden/);
    const added = preview('mcp_create_server', {
      name: 'Calendar',
      endpointUrl: 'https://calendar.example.org/mcp',
    });
    expect(added?.rows.map(({ value }) => value)).toEqual([
      'Calendar',
      'https://calendar.example.org/mcp',
      'settings.mcp.list.status.disabled',
    ]);
  });
});
