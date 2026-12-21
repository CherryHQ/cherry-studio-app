import { Button } from '@cherrystudio/ui/components';
import { Text } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { DESKTOP_DISPATCH_MAX_TEXT_LENGTH } from '@/shared/data/types/desktopDispatchTool';

import { ToolApprovalContent } from '../ToolApprovalContent';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) =>
      options ? `${key} ${JSON.stringify(options)}` : key,
  }),
}));

jest.mock('@/frontend/components/MessageDetail', () => {
  const { Text: MockText } = jest.requireActual('react-native');
  return {
    MessageDetailValue: ({ value }: { value: unknown }) => (
      <MockText>{JSON.stringify(value)}</MockText>
    ),
  };
});

jest.mock('@/frontend/components/MarkdownText', () => {
  const { Text: MockText } = jest.requireActual('react-native');
  return { MarkdownText: ({ markdown }: { markdown: string }) => <MockText>{markdown}</MockText> };
});

describe('ToolApprovalContent', () => {
  let renderer: ReactTestRenderer;

  afterEach(async () => {
    await act(() => renderer.unmount());
  });

  function render(toolName: string, input: unknown) {
    const approval = { approvalId: 'approval-1', displayName: toolName, toolName, input };
    act(() => {
      renderer = create(<ToolApprovalContent approval={approval} />);
    });
  }

  async function press(label: string) {
    const button = renderer.root
      .findAllByType(Button)
      .find((node) => node.findByType(Button.Label).props.children === label);
    if (!button) throw new Error(`no button labelled ${label}`);
    await act(async () => button.props.onPress());
  }

  function renderedTexts(): string[] {
    return renderer.root
      .findAllByType(Text)
      .map((node) => node.props.children)
      .filter((child): child is string => typeof child === 'string');
  }

  test('presents skill creation as readable content with raw arguments behind an explicit action', async () => {
    const input = {
      name: 'meeting-notes',
      description: 'Organize meeting notes',
      compatibility: 'Requires calendar access',
      instructions: '## Steps\n\nSummarize the decisions.',
    };
    render('create_skill', input);

    expect(renderedTexts()).toEqual(
      expect.arrayContaining([
        input.name,
        input.description,
        input.compatibility,
        input.instructions,
        'skills.approval.createDescription',
      ]),
    );
    expect(renderedTexts()).not.toContain(JSON.stringify(input));
    await press('skills.approval.showDetails');
    expect(renderedTexts()).toContain(JSON.stringify(input));
    await press('skills.approval.hideDetails');
    expect(renderedTexts()).not.toContain(JSON.stringify(input));
  });

  test('explains skill installation and shows the URL before expanding arguments', async () => {
    const input = { url: 'https://skills.cherryin.ai/example' };
    render('install_skill', input);

    expect(renderedTexts()).toContain('skills.approval.installDescription');
    expect(renderedTexts()).toContain(input.url);
    expect(renderedTexts()).not.toContain(JSON.stringify(input));
    await press('skills.approval.showDetails');
    expect(renderedTexts()).toContain(JSON.stringify(input));
  });

  test.each([
    ['bash', { command: 'ls' }],
    ['create_skill', { name: 'missing-instructions' }],
    ['install_skill', { url: null }],
  ] as const)(
    'shows arguments directly for %s without a valid specialized preview',
    (toolName, input) => {
      render(toolName, input);
      expect(renderedTexts()).toContain(JSON.stringify(input));
    },
  );

  test('shows desktop dispatch details without raw internal JSON and expands long briefs on request', async () => {
    const text = 'A long brief. '.repeat(3_000);
    const input = {
      connectionId: 'desktop-1',
      connectionName: 'Studio Desktop',
      agentId: 'agent-1',
      agentName: 'Research',
      workspace: { kind: 'registered', id: 'reports' },
      workspaceName: 'Reports',
      title: 'Summarize the report',
      text,
      textCharLength: text.length,
      attachments: [
        {
          fileEntryId: '00000000-0000-7000-8000-000000000001',
          name: 'report.pdf',
          mediaType: 'application/pdf',
        },
      ],
    };
    render('desktop_dispatch_task', input);

    expect(text.length).toBeGreaterThan(DESKTOP_DISPATCH_MAX_TEXT_LENGTH);
    const collapsedPreview = `${text.slice(0, 800)}…`;
    expect(renderedTexts()).toEqual(
      expect.arrayContaining([
        input.connectionName,
        input.agentName,
        input.workspaceName,
        input.title,
        collapsedPreview,
        `desktopDispatch.approval.characterCount ${JSON.stringify({ count: text.length })}`,
        'desktopDispatch.approval.spillHint {"extension":".md"}',
        'report.pdf',
      ]),
    );
    expect(renderedTexts()).not.toContain(text);
    expect(renderedTexts()).not.toContain(JSON.stringify(input));

    await press('desktopDispatch.approval.showDetails');
    expect(renderedTexts()).toContain(text);
    expect(renderedTexts()).not.toContain(JSON.stringify(input));
    await press('desktopDispatch.approval.hideDetails');
    expect(renderedTexts()).toContain(collapsedPreview);
    expect(renderedTexts()).not.toContain(text);
  });

  test('hides raw desktop dispatch arguments when the input is invalid', () => {
    render('desktop_dispatch_task', {
      connection_id: 'conn-secret-uuid',
      agent_id: 'agent-secret-uuid',
      title: '   ',
      text: 'Run task',
    });

    expect(renderedTexts()).toEqual(['remoteAgent.interactionUnavailable']);
  });

  test('localizes the default workspace, marks unverified target IDs explicitly, and hides character count on ordinary dispatches', () => {
    const text = 'Summarize findings';
    const input = {
      connectionId: 'desktop-1',
      connectionName: 'Studio Desktop',
      agentId: 'agent-uuid-1',
      agentName: 'agent-uuid-1',
      workspace: { kind: 'system' },
      workspaceName: 'System default',
      title: 'Summarize the report',
      text,
      textCharLength: text.length,
      attachments: [],
    };
    render('desktop_dispatch_task', input);

    expect(renderedTexts()).toContain('desktopDispatch.workspace.systemDefault');
    expect(renderedTexts()).not.toContain(input.workspaceName);
    expect(renderedTexts()).toContain(
      'desktopDispatch.approval.unverifiedTarget {"id":"agent-uuid-1"}',
    );
    expect(renderedTexts()).toContain(text);
    expect(renderedTexts()).not.toContain('desktopDispatch.approval.showDetails');
    expect(
      renderedTexts().some((value) => value.startsWith('desktopDispatch.approval.characterCount')),
    ).toBe(false);
  });
});
