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
