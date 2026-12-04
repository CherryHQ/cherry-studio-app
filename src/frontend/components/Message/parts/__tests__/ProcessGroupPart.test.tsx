import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type { CherryMessagePart } from '@/shared/data/types/message';
import { withCherryMeta } from '@/shared/data/types/uiParts';

import type { MessageListItem } from '../../types';
import { ProcessGroupPart } from '../ProcessGroupPart';
import type { ToolMessagePart } from '../tools/toolPartState';
import { ToolRendererProvider } from '../tools/ToolRendererContext';

let mockAutoCollapseProcess = true;

jest.mock('@/frontend/data/hooks', () => ({
  usePreference: (key: string) => {
    if (key !== 'chat.process.auto_collapse') throw new Error(`Unexpected preference: ${key}`);
    return [mockAutoCollapseProcess, jest.fn()];
  },
}));

jest.mock('@cherrystudio/ui/components', () => {
  const { createElement } = jest.requireActual('react');

  return {
    MessagePart: {
      Process: ({ children, ...props }: { children: unknown }) =>
        createElement('MessagePartProcess', props, children),
      ToolGroup: ({ children, expanded, ...props }: { children: unknown; expanded: boolean }) =>
        createElement('MessagePartToolGroup', { ...props, expanded }, expanded ? children : null),
    },
  };
});

jest.mock('@/frontend/hooks/file', () => ({
  useFileOcrState: () => undefined,
  useAudioTranscriptionActivity: () => undefined,
}));

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, values: { seconds?: number; count?: number } = {}) =>
      key === 'chat.process.elapsed'
        ? `${values.seconds} 秒`
        : values.count === undefined
          ? key
          : `${key}:${values.count}`,
  }),
}));

jest.mock('../MessagePartRenderer', () => {
  const { createElement } = jest.requireActual('react');

  return {
    MessagePartRenderer: (props: object) => createElement('MessagePartRenderer', props),
  };
});

jest.mock('../../list/MessageListDisclosureContext', () => ({
  useMessageListDisclosureToggle: () => jest.fn(),
}));

describe('ProcessGroupPart', () => {
  let renderer: ReactTestRenderer | undefined;

  beforeEach(() => {
    mockAutoCollapseProcess = true;
  });

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
  });

  test.each([
    { status: 'success', autoCollapse: true, isProcessOpen: false },
    { status: 'success', autoCollapse: false, isProcessOpen: true },
    { status: 'paused', autoCollapse: true, isProcessOpen: true },
    { status: 'error', autoCollapse: true, isProcessOpen: true },
  ] as const)(
    'retains opened tool state on $status and starts the process open=$isProcessOpen with auto-collapse=$autoCollapse',
    ({ status, autoCollapse, isProcessOpen }) => {
      mockAutoCollapseProcess = autoCollapse;
      const call = (id: string): ToolMessagePart => ({
        type: 'dynamic-tool',
        toolName: 'read_file',
        toolCallId: id,
        input: {},
        output: 'file',
        state: 'output-available',
      });
      const draw = (parts: ToolMessagePart[], status: MessageListItem['status']) => (
        <ProcessGroupPart
          citationText={new Map()}
          items={parts.map((part, index) => ({ part, index, key: part.toolCallId }))}
          message={{ id: 'reply', role: 'assistant', status, data: { parts } }}
          messageParts={parts}
          renderMode="markdown"
        />
      );
      act(() => {
        renderer = create(draw([call('first')], 'pending'));
      });
      expect(renderer!.root.findAllByType('MessagePartRenderer')).toHaveLength(0);
      act(() => renderer!.root.findByType('MessagePartToolGroup').props.onExpandedChange(true));
      expect(renderer!.root.findAllByType('MessagePartRenderer')).toHaveLength(1);

      act(() => renderer!.update(draw([call('first'), call('second')], 'pending')));
      expect(renderer!.root.findAllByType('MessagePartRenderer')).toHaveLength(2);
      expect(renderer!.root.findByType('MessagePartProcess').props.state).toBe('running');
      act(() => renderer!.update(draw([call('first'), call('second')], status)));
      expect(renderer!.root.findByType('MessagePartProcess').props.title).toBe(
        'chat.process.toolCalls:2',
      );
      expect(renderer!.root.findByType('MessagePartProcess').props.defaultExpanded).toBe(
        isProcessOpen,
      );
      expect(renderer!.root.findByType('MessagePartToolGroup').props.expanded).toBe(true);
      expect(renderer!.root.findAllByType('MessagePartRenderer')).toHaveLength(2);
      act(() => renderer!.root.findByType('MessagePartToolGroup').props.onExpandedChange(false));
      expect(renderer!.root.findAllByType('MessagePartRenderer')).toHaveLength(0);
    },
  );

  test.each([true, false])(
    'waits for the entire reply to finish before applying process auto-collapse=%s to a tool-free reply',
    (autoCollapse) => {
      mockAutoCollapseProcess = autoCollapse;
      const reasoning = { state: 'done', text: 'Reasoning', type: 'reasoning' } as const;
      const parts = [reasoning, { state: 'streaming', text: 'Answer', type: 'text' }] as const;
      const draw = (status: MessageListItem['status']) => (
        <ProcessGroupPart
          citationText={new Map()}
          items={[{ index: 0, key: 'reasoning', part: reasoning }]}
          message={{ id: 'reply', role: 'assistant', status, data: { parts: [...parts] } }}
          messageParts={parts}
          renderMode="markdown"
        />
      );
      act(() => {
        renderer = create(draw('pending'));
      });
      expect(renderer!.root.findByType('MessagePartProcess').props.state).toBe('running');
      expect(renderer!.root.findByType('MessagePartRenderer').props.part).toBe(reasoning);

      act(() => renderer!.update(draw('success')));

      expect(renderer!.root.findByType('MessagePartProcess').props.defaultExpanded).toBe(
        !autoCollapse,
      );
    },
  );

  test('keeps remote-style narration between calls inside one genuinely collapsed group', () => {
    const parts: CherryMessagePart[] = [
      { type: 'text', text: 'Checking the project', state: 'done' },
      {
        type: 'dynamic-tool',
        toolName: 'read_file',
        toolCallId: 'read',
        input: {},
        output: 'file',
        state: 'output-available',
      },
      { type: 'text', text: 'Found the relevant file', state: 'done' },
      {
        type: 'dynamic-tool',
        toolName: 'write_file',
        toolCallId: 'write',
        input: {},
        output: 'saved',
        state: 'output-available',
      },
    ];
    act(() => {
      renderer = create(
        <ProcessGroupPart
          citationText={new Map()}
          items={parts.map((part, index) => ({ part, index, key: `part-${index}` }))}
          message={{ id: 'remote-reply', role: 'assistant', status: 'pending', data: { parts } }}
          messageParts={parts}
          renderMode="markdown"
        />,
      );
    });
    expect(renderer!.root.findAllByType('MessagePartToolGroup')).toHaveLength(1);
    expect(renderer!.root.findAllByType('MessagePartRenderer')).toHaveLength(0);

    act(() => renderer!.root.findByType('MessagePartToolGroup').props.onExpandedChange(true));
    expect(renderer!.root.findAllByType('MessagePartRenderer')).toHaveLength(4);

    act(() => renderer!.root.findByType('MessagePartToolGroup').props.onExpandedChange(false));
    expect(renderer!.root.findAllByType('MessagePartRenderer')).toHaveLength(0);
  });

  test('shows a neutral operation count on settled multi-tool groups and unwraps settled single-tool groups', () => {
    const getToolTitle = jest.fn((name: string) => `title:${name}`);
    const commands = ['first', 'second'].map<ToolMessagePart>((toolCallId) => ({
      type: 'dynamic-tool',
      toolName: 'bash',
      toolCallId,
      state: 'output-available',
      input: undefined,
      output: undefined,
    }));
    act(() => {
      renderer = create(
        <ToolRendererProvider getToolTitle={getToolTitle} renderTool={() => null}>
          <ProcessGroupPart
            citationText={new Map()}
            items={commands.map((part, index) => ({ part, index, key: part.toolCallId }))}
            message={{
              id: 'remote-reply',
              role: 'assistant',
              status: 'success',
              data: { parts: commands },
            }}
            messageParts={commands}
            renderMode="markdown"
          />
        </ToolRendererProvider>,
      );
    });
    const repeatedGroup = renderer!.root.findByType('MessagePartToolGroup');
    expect(repeatedGroup.props.title).toBe('title:bash');
    expect(repeatedGroup.props.statusText).toBe('chat.toolGroup.title:2');
    expect(repeatedGroup.props.statusTone).toBe('default');
    expect(repeatedGroup.props.expanded).toBe(false);
    expect(getToolTitle).toHaveBeenCalledWith('bash');

    // A settled single-tool group unwraps directly under MessagePart.Process without a duplicate wrapper.
    const singleCommand = commands.slice(0, 1);
    const singleParts: CherryMessagePart[] = [
      { type: 'reasoning', state: 'done', text: 'Thinking' },
      singleCommand[0],
    ];
    act(() => {
      renderer!.update(
        <ToolRendererProvider getToolTitle={getToolTitle} renderTool={() => null}>
          <ProcessGroupPart
            citationText={new Map()}
            items={singleParts.map((part, index) => ({ part, index, key: `single-${index}` }))}
            message={{
              id: 'remote-reply',
              role: 'assistant',
              status: 'success',
              data: { parts: singleParts },
            }}
            messageParts={singleParts}
            renderMode="markdown"
          />
        </ToolRendererProvider>,
      );
    });
    expect(renderer!.root.findAllByType('MessagePartToolGroup')).toHaveLength(0);
    expect(renderer!.root.findAllByType('MessagePartRenderer')).toHaveLength(2);
    expect(renderer!.root.findByType('MessagePartProcess').props.title).toBe(
      'chat.process.toolCalls:1',
    );
  });

  test('surfaces pending approvals and failed tool outcomes at collapsed process and tool-group levels', () => {
    const base = { type: 'dynamic-tool' as const, toolName: 'read_file', input: {} };
    const parts: ToolMessagePart[] = [
      {
        ...base,
        toolCallId: 'approval',
        state: 'approval-requested',
        approval: { id: 'approval' },
      },
      { ...base, toolCallId: 'failed', state: 'output-error', errorText: 'failure' },
      {
        ...base,
        toolCallId: 'denied',
        state: 'output-denied',
        approval: { id: 'denied', approved: false },
      },
      { ...base, toolCallId: 'mcp-error', state: 'output-available', output: { isError: true } },
    ];
    act(() => {
      renderer = create(
        <ProcessGroupPart
          citationText={new Map()}
          items={parts.map((part, index) => ({ part, index, key: part.toolCallId }))}
          message={{ id: 'reply', role: 'assistant', status: 'success', data: { parts } }}
          messageParts={parts}
          renderMode="markdown"
        />,
      );
    });
    expect(renderer!.root.findAllByType('MessagePartRenderer')).toHaveLength(0);
    const process = renderer!.root.findByType('MessagePartProcess');
    const group = renderer!.root.findByType('MessagePartToolGroup');
    // Pending approvals take precedence over failures with warning tone.
    expect(process.props.statusText).toBe('chat.toolGroup.approvalCount:1');
    expect(process.props.statusTone).toBe('warning');
    expect(group.props.title).toBe('chat.builtinTool.file.read');
    expect(group.props.statusText).toBe('chat.toolGroup.approvalCount:1');
    expect(group.props.statusTone).toBe('warning');

    // Multi-tool settled run with failures surfaces danger tone and failed count on both summaries.
    const multiFailedParts = parts.slice(1);
    act(() => {
      renderer!.update(
        <ProcessGroupPart
          citationText={new Map()}
          items={multiFailedParts.map((part, index) => ({ part, index, key: part.toolCallId }))}
          message={{
            id: 'reply',
            role: 'assistant',
            status: 'success',
            stats: { runtimeTiming: { startedAt: 0, completedAt: 7_000, spans: [] } },
            data: { parts: multiFailedParts },
          }}
          messageParts={multiFailedParts}
          renderMode="markdown"
        />,
      );
    });
    expect(renderer!.root.findByType('MessagePartProcess').props).toMatchObject({
      statusText: 'chat.toolGroup.failedCount:2 · 7 秒',
      statusTone: 'danger',
      title: 'chat.process.toolCalls:3',
    });
    expect(renderer!.root.findByType('MessagePartToolGroup').props).toMatchObject({
      statusText: 'chat.toolGroup.failedCount:2',
      statusTone: 'danger',
    });

    // Single failed tool surfaces callError directly on collapsed process and unwraps the inner ToolGroup.
    const singleFailed = parts.slice(1, 2);
    act(() => {
      renderer!.update(
        <ProcessGroupPart
          citationText={new Map()}
          items={singleFailed.map((part, index) => ({ part, index, key: part.toolCallId }))}
          message={{
            id: 'reply',
            role: 'assistant',
            status: 'success',
            stats: { runtimeTiming: { startedAt: 0, completedAt: 7_000, spans: [] } },
            data: { parts: singleFailed },
          }}
          messageParts={singleFailed}
          renderMode="markdown"
        />,
      );
    });
    expect(renderer!.root.findByType('MessagePartProcess').props).toMatchObject({
      statusText: 'chat.tool.callError · 7 秒',
      statusTone: 'danger',
      title: 'chat.process.toolCalls:1',
    });
    expect(renderer!.root.findAllByType('MessagePartToolGroup')).toHaveLength(0);
    expect(renderer!.root.findAllByType('MessagePartRenderer')).toHaveLength(1);

    // App-settled unfinished calls are not flagged as tool failures.
    const appSettled: CherryMessagePart[] = [
      withCherryMeta(
        {
          ...base,
          toolCallId: 'unfinished',
          state: 'output-error',
          errorText: '',
        },
        { settledByApp: true },
      ),
    ];
    act(() => {
      renderer!.update(
        <ProcessGroupPart
          citationText={new Map()}
          items={[{ part: appSettled[0], index: 0, key: 'unfinished' }]}
          message={{
            id: 'reply',
            role: 'assistant',
            status: 'paused',
            data: { parts: appSettled },
          }}
          messageParts={appSettled}
          renderMode="markdown"
        />,
      );
    });
    expect(renderer!.root.findByType('MessagePartProcess').props.statusTone).toBeUndefined();
    expect(renderer!.root.findByType('MessagePartProcess').props.statusText).toBeUndefined();
  });

  test('uses a neutral activity title for a run with several different tools', () => {
    const parts: ToolMessagePart[] = ['read_file', 'write_file', 'web_search'].map(
      (toolName, index) => ({
        type: 'dynamic-tool',
        toolCallId: `call-${index}`,
        toolName,
        input: {},
        output: 'done',
        state: 'output-available',
      }),
    );
    act(() => {
      renderer = create(
        <ProcessGroupPart
          citationText={new Map()}
          items={parts.map((part, index) => ({ part, index, key: part.toolCallId }))}
          message={{ id: 'reply', role: 'assistant', status: 'success', data: { parts } }}
          messageParts={parts}
          renderMode="markdown"
        />,
      );
    });
    expect(renderer!.root.findByType('MessagePartToolGroup').props).toMatchObject({
      title: 'chat.toolGroup.activity',
      statusText: 'chat.toolGroup.title:3',
      statusTone: 'default',
    });
  });

  test('does not keep an earlier remote reasoning run active once narration follows it', () => {
    const parts: NonNullable<MessageListItem['data']['parts']> = [
      {
        type: 'dynamic-tool',
        toolCallId: 'read',
        toolName: 'read_file',
        input: {},
        state: 'output-available',
        output: 'file',
      },
      { type: 'reasoning', state: 'streaming', text: 'Reasoning' },
      { type: 'text', state: 'streaming', text: 'Here is the answer' },
    ];
    act(() => {
      renderer = create(
        <ProcessGroupPart
          citationText={new Map()}
          items={parts.slice(0, 2).map((part, index) => ({ part, index, key: `part-${index}` }))}
          message={{ id: 'reply', role: 'assistant', status: 'pending', data: { parts } }}
          messageParts={parts}
          renderMode="markdown"
        />,
      );
    });
    expect(renderer!.root.findByType('MessagePartToolGroup').props.state).toBe('complete');
    act(() => renderer!.root.findByType('MessagePartToolGroup').props.onExpandedChange(true));
    const reasoning = renderer!.root
      .findAllByType('MessagePartRenderer')
      .find((node) => node.props.part.type === 'reasoning');
    expect(reasoning!.props.isStreaming).toBe(false);
  });

  test('does not invent a duration for remote messages without timing metadata', () => {
    const part = { state: 'done' as const, text: 'Reasoning', type: 'reasoning' as const };
    const message: MessageListItem = {
      id: 'remote-reply',
      role: 'assistant',
      status: 'success',
      data: { parts: [part] },
    };
    act(() => {
      renderer = create(
        <ProcessGroupPart
          citationText={new Map()}
          items={[{ index: 0, key: 'reasoning', part }]}
          message={message}
          messageParts={[part]}
          renderMode="markdown"
        />,
      );
    });
    expect(renderer!.root.findByType('MessagePartProcess').props.title).toBe(
      'chat.process.processed',
    );
  });

  test('uses runtime timing and excludes overlapping approval waits', () => {
    const part = { state: 'done' as const, text: 'Reasoning', type: 'reasoning' as const };
    const message: MessageListItem = {
      createdAt: '2026-09-02T00:00:00.000Z',
      data: { parts: [part] },
      id: 'assistant-1',
      role: 'assistant',
      status: 'success',
      stats: {
        runtimeTiming: {
          startedAt: 1_000,
          completedAt: 21_000,
          spans: [
            {
              id: 'approval:one',
              kind: 'approval-wait',
              approvalId: 'one',
              toolCallId: 'tool-one',
              startedAt: 3_000,
              completedAt: 6_000,
            },
            {
              id: 'approval:two',
              kind: 'approval-wait',
              approvalId: 'two',
              toolCallId: 'tool-two',
              startedAt: 5_000,
              completedAt: 9_000,
            },
          ],
        },
      },
    };

    act(() => {
      renderer = create(
        <ProcessGroupPart
          citationText={new Map()}
          items={[{ index: 0, key: 'reasoning-1', part }]}
          message={message}
          messageParts={[part]}
          renderMode="markdown"
        />,
      );
    });

    expect(renderer!.root.findByType('MessagePartProcess').props).toMatchObject({
      state: 'complete',
      title: 'chat.process.processed',
      statusText: '14 秒',
    });
    expect(renderer!.root.findByType('MessagePartRenderer').props.isStreaming).toBe(false);
  });
});
