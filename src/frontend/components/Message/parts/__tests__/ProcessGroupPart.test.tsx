import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type { CherryMessagePart } from '@/shared/data/types/message';

import type { MessageListItem } from '../../types';
import { ProcessGroupPart } from '../ProcessGroupPart';
import { hasFileWriteIssue, type ToolMessagePart } from '../tools/toolPartState';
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
    t: (key: string, values: { seconds?: number; count?: number; completed?: number } = {}) =>
      key === 'chat.subagent.progress'
        ? `${values.completed}/${values.count}`
        : key === 'chat.process.elapsed'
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

describe('ProcessGroupPart', () => {
  let renderer: ReactTestRenderer | undefined;

  beforeEach(() => {
    mockAutoCollapseProcess = true;
  });

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
  });

  function renderTasks(last: 'running' | 'completed' | 'failed' | 'stopped' | 'interrupted') {
    const parts = ['completed', 'completed', last].map(
      (state, index): ToolMessagePart => ({
        type: 'dynamic-tool',
        toolName: 'subagent',
        toolRef: { source: 'meta', name: 'subagent' },
        toolCallId: String(index),
        input: { description: 'Check notes' },
        ...(state === 'running'
          ? { state: 'input-available' as const }
          : { state: 'output-available' as const, output: { state, id: String(index) } }),
      }),
    );
    const view = (
      <ProcessGroupPart
        citationText={new Map()}
        items={parts.map((part, index) => ({ part, index, key: part.toolCallId }))}
        message={{
          id: 'reply',
          role: 'assistant',
          status: last === 'running' ? 'pending' : 'success',
          data: { parts },
        }}
        messageParts={parts}
        renderMode="markdown"
      />
    );
    act(() => {
      if (renderer) renderer.update(view);
      else renderer = create(view);
    });
    return renderer!.root.findByType('MessagePartToolGroup');
  }

  test('running tasks open with progress and fold on success until manually reopened', () => {
    const live = renderTasks('running');
    expect(live.props).toMatchObject({ expanded: true, title: '2/3' });
    expect(renderer!.root.findAllByType('MessagePartRenderer')).toHaveLength(3);
    act(() => live.props.onExpandedChange(false));
    expect(renderTasks('running').props.expanded).toBe(false);
    act(() => live.props.onExpandedChange(true));
    const completed = renderTasks('completed');
    expect(completed.props).toMatchObject({ expanded: false, title: '3/3' });
    act(() => completed.props.onExpandedChange(true));
    expect(renderTasks('completed').props.expanded).toBe(true);
  });

  test.each(['failed', 'stopped', 'interrupted'] as const)(
    'a %s task stays visible when the parent succeeds',
    (state) => {
      renderTasks('running');
      expect(renderTasks(state).props).toMatchObject({
        expanded: true,
        title: '2/3',
        statusTone: 'warning',
      });
    },
  );

  test('turning off auto-collapse keeps completed tasks open', () => {
    mockAutoCollapseProcess = false;
    renderTasks('running');
    expect(renderTasks('completed').props.expanded).toBe(true);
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
      const process = renderer!.root.findByType('MessagePartProcess');
      expect(process.props.expanded).toBe(isProcessOpen);
      if (!isProcessOpen) {
        expect(renderer!.root.findAllByType('MessagePartToolGroup')).toHaveLength(0);
        act(() => process.props.onExpandedChange(true));
      }
      expect(renderer!.root.findByType('MessagePartToolGroup').props.expanded).toBe(true);
      expect(renderer!.root.findAllByType('MessagePartRenderer')).toHaveLength(2);
      act(() => renderer!.root.findByType('MessagePartToolGroup').props.onExpandedChange(false));
      expect(renderer!.root.findAllByType('MessagePartRenderer')).toHaveLength(0);
    },
  );

  test.each([
    { status: 'success', autoCollapse: true, expanded: false },
    { status: 'success', autoCollapse: false, expanded: true },
    { status: 'paused', autoCollapse: true, expanded: true },
    { status: 'error', autoCollapse: true, expanded: true },
  ] as const)(
    'keeps the process root on $status and applies expanded=$expanded with auto-collapse=$autoCollapse',
    ({ status, autoCollapse, expanded }) => {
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
      const process = renderer!.root.findByType('MessagePartProcess');
      expect(process.props).toMatchObject({ state: 'running', expanded: true });
      const preview = renderer!.root.findByType('MessagePartRenderer');
      expect(preview.props.part).toBe(reasoning);

      act(() => renderer!.update(draw(status)));
      expect(renderer!.root.findByType('MessagePartProcess')).toBe(process);
      expect(process.props).toMatchObject({ state: 'complete', expanded });
      if (expanded) expect(renderer!.root.findByType('MessagePartRenderer')).toBe(preview);

      act(() => process.props.onExpandedChange(!expanded));
      expect(process.props.expanded).toBe(!expanded);
      act(() => renderer!.update(draw('pending')));
      act(() => renderer!.update(draw(status)));
      expect(process.props.expanded).toBe(!expanded);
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

  test('shows a neutral operation count on multi-tool groups without mutating tool titles and omits count on single-tool groups', () => {
    mockAutoCollapseProcess = false;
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

    const singleCommand = commands.slice(0, 1);
    act(() => {
      renderer!.update(
        <ToolRendererProvider getToolTitle={getToolTitle} renderTool={() => null}>
          <ProcessGroupPart
            citationText={new Map()}
            items={singleCommand.map((part, index) => ({ part, index, key: part.toolCallId }))}
            message={{
              id: 'remote-reply',
              role: 'assistant',
              status: 'success',
              data: { parts: singleCommand },
            }}
            messageParts={singleCommand}
            renderMode="markdown"
          />
        </ToolRendererProvider>,
      );
    });
    const singleGroup = renderer!.root.findByType('MessagePartToolGroup');
    expect(singleGroup.props.title).toBe('title:bash');
    expect(singleGroup.props.statusText).toBeUndefined();
  });

  test.each(['write_file', 'edit_file'])(
    'keeps a rejected %s visible when a successful reply collapses',
    (toolName) => {
      const part: ToolMessagePart = {
        type: 'dynamic-tool',
        toolCallId: 'write',
        toolName,
        toolMetadata: { cherry: { tool: { type: 'builtin' } } },
        state: 'output-available',
        input: {},
        output: { status: 'error', code: 'CONFLICT' },
      };
      act(() => {
        renderer = create(
          <ProcessGroupPart
            citationText={new Map()}
            items={[{ part, index: 0, key: part.toolCallId }]}
            message={{ id: 'reply', role: 'assistant', status: 'success', data: { parts: [part] } }}
            messageParts={[part]}
            renderMode="markdown"
          />,
        );
      });
      const process = renderer!.root.findByType('MessagePartProcess');
      expect(process.props).toMatchObject({
        expanded: false,
        state: 'complete',
        statusTone: 'warning',
        statusText: 'chat.process.fileWriteIssue',
      });
      act(() => process.props.onExpandedChange(true));
      expect(renderer!.root.findByType('MessagePartToolGroup').props).toMatchObject({
        statusTone: 'warning',
        statusText: 'chat.process.fileWriteIssue',
      });
    },
  );

  test('only flags failed built-in file writes, even when another tool shares the name', () => {
    const part: ToolMessagePart = {
      type: 'dynamic-tool',
      toolCallId: 'write',
      toolName: 'write_file',
      input: {},
      state: 'output-error',
      errorText: 'failed',
    };
    expect(hasFileWriteIssue([part])).toBe(false);
    expect(
      hasFileWriteIssue([{ ...part, toolMetadata: { cherry: { tool: { type: 'mcp' } } } }]),
    ).toBe(false);
    const toolRef = { source: 'builtin' as const, capabilityId: 'write_file' };
    expect(hasFileWriteIssue([{ ...part, toolRef }])).toBe(true);
    expect(
      hasFileWriteIssue([
        {
          type: 'dynamic-tool',
          toolCallId: 'saved',
          toolName: 'write_file',
          toolRef,
          input: {},
          state: 'output-available',
          output: { status: 'created', effect: 'draft_updated' },
        },
      ]),
    ).toBe(false);
  });

  test('keeps process and tool summaries neutral while preserving pending approvals', () => {
    mockAutoCollapseProcess = false;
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
    expect(process.props.statusText).toBeUndefined();
    expect(process.props.statusTone).toBeUndefined();
    expect(group.props.title).toBe('chat.builtinTool.file.read');
    expect(group.props.statusText).toBe('chat.toolGroup.approvalCount:1');
    expect(group.props.statusTone).toBe('warning');

    const failedParts = parts.slice(1, 2);
    act(() => {
      renderer!.update(
        <ProcessGroupPart
          citationText={new Map()}
          items={failedParts.map((part, index) => ({ part, index, key: part.toolCallId }))}
          message={{
            id: 'reply',
            role: 'assistant',
            status: 'success',
            data: { parts: failedParts },
          }}
          messageParts={failedParts}
          renderMode="markdown"
        />,
      );
    });
    expect(renderer!.root.findByType('MessagePartToolGroup').props).toMatchObject({
      statusTone: 'default',
      title: 'chat.builtinTool.file.read',
    });
    expect(renderer!.root.findByType('MessagePartToolGroup').props.statusText).toBeUndefined();
  });

  test('uses a neutral activity title for a run with several different tools', () => {
    mockAutoCollapseProcess = false;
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
    mockAutoCollapseProcess = false;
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
