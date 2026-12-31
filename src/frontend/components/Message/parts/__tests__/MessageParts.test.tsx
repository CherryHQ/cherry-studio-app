import type { ReactElement, ReactNode } from 'react';
import { Text } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type { MessageStatus } from '@/shared/data/types/message';

import type { MessageListItem } from '../../types';
import { MessageParts } from '../MessageParts';

jest.mock('../ReasoningPart', () => ({
  ReasoningDetailProvider: ({ children }: { children: ReactNode }) => children,
}));

jest.mock('@cherrystudio/ui/components', () => ({
  ContextMenuExclusion: ({ children }: { children: ReactNode }) => children,
  AttachmentImage: () => null,
  FilePlaceholder: Object.assign(() => null, { Attachment: () => null, List: () => null }),

  Typography: jest.requireActual('@cherrystudio/ui/components').Typography,
  MessagePart: {
    Pending: (props: object) => jest.requireActual('react').createElement('Pending', props),
    Status: (props: object) => jest.requireActual('react').createElement('Status', props),
  },
}));

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

jest.mock('../MessagePartRenderer', () => {
  const { createElement } = jest.requireActual('react');

  return {
    MessagePartRenderer: (props: object) => createElement('MessagePartRenderer', props),
  };
});

jest.mock('../SourceGroup', () => {
  const { createElement } = jest.requireActual('react');

  return {
    SourceGroup: (props: object) => createElement('SourceGroup', props),
  };
});

jest.mock('../GoogleSearchSuggestions', () => {
  const { createElement } = jest.requireActual('react');

  return {
    GoogleSearchSuggestions: (props: object) => createElement('GoogleSearchSuggestions', props),
  };
});

jest.mock('../GeneratedFileStrip', () => {
  const { createElement } = jest.requireActual('react');

  return {
    GeneratedFileStrip: (props: object) => createElement('GeneratedFileStrip', props),
  };
});

jest.mock('../ProcessGroupPart', () => {
  const { createElement } = jest.requireActual('react');

  return {
    ProcessGroupPart: (props: object) => createElement('ProcessGroupPart', props),
  };
});

const answeredQuestion = {
  type: 'dynamic-tool',
  toolName: 'ask_user_question',
  toolCallId: 'question',
  state: 'output-available',
  input: {},
  output: {},
} as const;

describe('MessageParts', () => {
  test('shows the live viewport while running and a process receipt with the settled answer', () => {
    const opening = {
      type: 'dynamic-tool',
      toolCallId: 'open',
      input: {},
      toolName: 'browser_open',
      state: 'input-available',
    } as const;
    const receipt = { ...opening, state: 'output-available', output: { status: 'page' } } as const;
    const renderer = render(
      <MessageParts
        activity={<Text testID="viewport">Website</Text>}
        message={{
          ...makeMessage('pending'),
          data: { parts: [opening] },
        }}
      />,
    );
    expect(renderer.root.findByProps({ testID: 'viewport' })).toBeDefined();
    expect(renderer.root.findAllByType('Pending')).toHaveLength(0);
    expect(renderer.root.findAllByType('ProcessGroupPart')).toHaveLength(0);
    expect(renderer.root.findAllByType('MessagePartRenderer')).toHaveLength(0);

    const answer = { type: 'text', text: 'Done' } as const;
    act(() =>
      renderer.update(
        <MessageParts
          message={{ ...makeMessage('success'), data: { parts: [receipt, answer] } }}
        />,
      ),
    );
    expect(renderer.root.findAllByProps({ testID: 'viewport' })).toHaveLength(0);
    expect(renderer.root.findByType('ProcessGroupPart').props.items[0].part).toEqual(receipt);
    expect(renderer.root.findByType('MessagePartRenderer').props.part).toEqual(answer);
  });

  test('shows waiting for an empty pending assistant message', () => {
    const renderer = render(
      <MessageParts message={{ ...makeMessage('pending'), data: { parts: [] } }} />,
    );

    expect(renderer.root.findByType('Pending').props.accessibilityLabel).toBe(
      'chat.message.waitingForResponse',
    );
  });

  test.each([
    { name: 'no parts', parts: [] },
    {
      name: 'only reasoning and empty text',
      parts: [
        { type: 'reasoning', state: 'done', text: 'Thinking about the answer.' },
        { type: 'text', state: 'done', text: '   ' },
      ],
    },
  ] satisfies { name: string; parts: NonNullable<MessageListItem['data']['parts']> }[])(
    'shows a stopped outcome with $name and returns to waiting on retry',
    ({ parts }) => {
      const pending = { ...makeMessage('pending'), data: { parts: [] } };
      const renderer = render(<MessageParts message={pending} />);

      act(() =>
        renderer.update(
          <MessageParts message={{ ...pending, status: 'paused', data: { parts } }} />,
        ),
      );

      expect(renderer.root.findAllByType(Text).map((node) => node.props.children)).toContain(
        'chat.message.stopped',
      );
      expect(renderer.root.findAllByType('Pending')).toHaveLength(0);

      act(() => renderer.update(<MessageParts message={pending} />));

      expect(renderer.root.findAllByType(Text).map((node) => node.props.children)).not.toContain(
        'chat.message.stopped',
      );
      expect(renderer.root.findAllByType('Pending')).toHaveLength(1);
    },
  );

  test.each([
    { name: 'partial answer', parts: [{ type: 'text', state: 'done', text: 'Partial answer' }] },
    { name: 'image', parts: [makeFilePart('image', 'result.png', 'image/png')] },
    { name: 'downloadable file', parts: [makeFilePart('file', 'report.md')] },
    {
      name: 'interruption error',
      parts: [
        {
          type: 'data-error',
          data: { code: 'INTERRUPTED', message: 'The app stopped.', retryable: true },
        },
      ],
    },
  ] satisfies { name: string; parts: NonNullable<MessageListItem['data']['parts']> }[])(
    'keeps the $name without an empty-answer stopped notice',
    ({ parts }) => {
      const renderer = render(
        <MessageParts message={{ ...makeMessage('paused'), data: { parts } }} />,
      );

      expect(renderer.root.findAllByType(Text).map((node) => node.props.children)).not.toContain(
        'chat.message.stopped',
      );
      expect(
        renderer.root.findAll(
          (node) => node.type === 'MessagePartRenderer' || node.type === 'GeneratedFileStrip',
        ),
      ).toHaveLength(1);
    },
  );

  test('does not restore connection feedback between visible question, reasoning and tool steps', () => {
    const question = {
      type: 'dynamic-tool' as const,
      toolName: 'ask_user_question',
      toolCallId: 'question',
      input: {},
      state: 'input-available' as const,
    };
    const reasoning = { type: 'reasoning', state: 'streaming', text: '' } as const;
    const tool = {
      type: 'dynamic-tool',
      toolName: 'write_file',
      toolCallId: 'write',
      state: 'input-available',
      input: {},
    } as const;
    const renderer = render(
      <MessageParts message={{ ...makeMessage('pending'), data: { parts: [question] } }} />,
    );
    const update = (
      parts: NonNullable<MessageListItem['data']['parts']>,
      status: MessageStatus = 'pending',
    ) => {
      act(() =>
        renderer.update(<MessageParts message={{ ...makeMessage(status), data: { parts } }} />),
      );
    };
    const feedbackOrder = () =>
      renderer.root
        .findAll(
          (node) =>
            node.type === 'ProcessGroupPart' ||
            node.type === 'MessagePartRenderer' ||
            node.type === 'Pending',
        )
        .map((node) => node.type);

    expect(feedbackOrder()).toEqual(['MessagePartRenderer']);

    update([answeredQuestion]);
    expect(feedbackOrder()).toEqual(['MessagePartRenderer']);

    update([answeredQuestion, reasoning]);
    expect(feedbackOrder()).toEqual(['ProcessGroupPart', 'MessagePartRenderer']);

    update([answeredQuestion, { ...reasoning, state: 'done' }, tool]);
    expect(feedbackOrder()).toEqual(['ProcessGroupPart', 'MessagePartRenderer']);

    const completed = [
      answeredQuestion,
      { ...tool, state: 'output-available', output: {} },
    ] as const;
    update(completed);
    expect(feedbackOrder()).toEqual(['ProcessGroupPart', 'MessagePartRenderer']);

    update([...completed, { type: 'text', state: 'streaming', text: 'Done.' }]);
    expect(feedbackOrder()).toEqual([
      'ProcessGroupPart',
      'MessagePartRenderer',
      'MessagePartRenderer',
    ]);

    update([...completed, { type: 'text', state: 'done', text: 'Done.' }], 'success');
    expect(renderer.root.findAllByType('Pending')).toHaveLength(0);
  });

  test.each(['success', 'error', 'paused'] as const)(
    'removes waiting when a silent reply becomes %s',
    (status) => {
      const message = { ...makeMessage('pending'), data: { parts: [] } };
      const renderer = render(<MessageParts message={message} />);
      expect(renderer.root.findAllByType('Pending')).toHaveLength(1);

      act(() => renderer.update(<MessageParts message={{ ...message, status }} />));

      expect(renderer.root.findAllByType('Pending')).toHaveLength(0);
    },
  );

  test('does not show assistant waiting feedback for a pending user message', () => {
    const renderer = render(<MessageParts message={{ ...makeMessage('pending'), role: 'user' }} />);

    expect(renderer.root.findAllByType('Pending')).toHaveLength(0);
  });

  test('ends connection feedback when an image appears before its explanatory text', () => {
    const id = '01a0c213-4cfb-741d-807e-624fedfa1ab8';
    const image = makeFilePart(id, 'result.png', 'image/png');
    const text = {
      type: 'text',
      state: 'streaming',
      text: `![Result](https://preview.cherry.ai/${id})`,
    } as const;
    const renderer = render(
      <MessageParts message={{ ...makeMessage('pending'), data: { parts: [image, text] } }} />,
    );

    expect(renderer.root.findAllByType('GeneratedFileStrip')).toHaveLength(1);
    expect(renderer.root.findAllByType('Pending')).toHaveLength(0);

    act(() => {
      renderer.update(
        <MessageParts
          message={{
            ...makeMessage('pending'),
            data: { parts: [image, { ...text, text: `${text.text}\n\nHere is the result.` }] },
          }}
        />,
      );
    });

    expect(renderer.root.findByType('MessagePartRenderer').props.part.text).toBe(
      'Here is the result.',
    );
    expect(renderer.root.findAllByType('GeneratedFileStrip')).toHaveLength(1);
    expect(renderer.root.findAllByType('Pending')).toHaveLength(0);
  });

  test.each([
    {
      name: 'completed text',
      parts: [{ type: 'text', state: 'done', text: 'Working on it.' }],
      waiting: false,
    },
    {
      name: 'empty streaming text',
      parts: [{ type: 'text', state: 'streaming', text: '' }],
      waiting: true,
    },
    {
      name: 'empty streaming reasoning',
      parts: [{ type: 'reasoning', state: 'streaming', text: '' }],
      waiting: false,
    },
    {
      name: 'running tool',
      parts: [
        {
          type: 'dynamic-tool',
          toolName: 'write_file',
          toolCallId: 'call',
          state: 'input-available',
          input: {},
        },
      ],
      waiting: false,
    },
    {
      name: 'pending approval',
      parts: [
        {
          type: 'dynamic-tool',
          toolName: 'write_file',
          toolCallId: 'call',
          state: 'approval-requested',
          input: {},
          approval: { id: 'approval' },
        },
      ],
      waiting: false,
    },
    {
      name: 'earlier reasoning followed by a completed tool',
      parts: [
        { type: 'reasoning', state: 'streaming', text: 'Earlier reasoning' },
        {
          type: 'dynamic-tool',
          toolName: 'write_file',
          toolCallId: 'call',
          state: 'output-available',
          input: {},
          output: {},
        },
      ],
      waiting: false,
    },
  ] satisfies {
    name: string;
    parts: NonNullable<MessageListItem['data']['parts']>;
    waiting: boolean;
  }[])('shows waiting=$waiting for $name', ({ parts, waiting }) => {
    const renderer = render(
      <MessageParts message={{ ...makeMessage('pending'), data: { parts } }} />,
    );
    expect(renderer.root.findAllByType('Pending')).toHaveLength(waiting ? 1 : 0);
  });

  test.each([
    ['pending', true],
    ['success', false],
    ['error', false],
    ['paused', false],
  ] as const)('status=%s passes isStreaming=%p', (status, isStreaming) => {
    const renderer = render(<MessageParts message={makeMessage(status)} />);

    expect(renderer.root.findByType('MessagePartRenderer').props.isStreaming).toBe(isStreaming);
    expect(renderer.root.findByType('MessagePartRenderer').props.resolvedText).toBeUndefined();
  });

  test('collects files into one strip and groups sources once', () => {
    const source = makeSourcePart();
    const message: MessageListItem = {
      ...makeMessage('success'),
      data: {
        parts: [
          { text: 'Hello', type: 'text' },
          makeFilePart('file-1', 'report.md'),
          makeFilePart('file-2', 'summary.md'),
          source,
        ],
      },
    };
    const renderer = render(<MessageParts message={message} />);

    const renderedPart = renderer.root.findByType('MessagePartRenderer');
    expect(renderedPart.props.part).toEqual({ text: 'Hello', type: 'text' });
    expect(renderer.root.findByType('GeneratedFileStrip').props.parts).toEqual([
      expect.objectContaining({ filename: 'report.md' }),
      expect.objectContaining({ filename: 'summary.md' }),
    ]);
    expect(renderer.root.findByType('SourceGroup').props.parts).toEqual(message.data.parts);
    expect(renderer.root.findAllByProps({ className: 'gap-1' })).toHaveLength(0);
  });

  test('shows supplied search suggestions below a settled answer, never as answer text', () => {
    const suggestions = {
      type: 'data-search-suggestions' as const,
      data: { html: '<div>Suggestions</div>' },
    };
    const answer = { text: 'Hello', type: 'text' as const };
    const withoutSources = render(
      <MessageParts
        message={{ ...makeMessage('success'), data: { parts: [answer, suggestions] } }}
      />,
    );
    expect(withoutSources.root.findByType('GoogleSearchSuggestions').props.html).toBe(
      suggestions.data.html,
    );
    expect(withoutSources.root.findAllByProps({ className: 'gap-1' })).toHaveLength(0);

    const parts = [answer, makeSourcePart(), suggestions];
    const settled = render(
      <MessageParts message={{ ...makeMessage('success'), data: { parts } }} />,
    );

    expect(settled.root.findAllByType('MessagePartRenderer')).toHaveLength(1);
    const searchSuggestions = settled.root.findByType('GoogleSearchSuggestions');
    expect(searchSuggestions.props.html).toBe(suggestions.data.html);
    const group = settled.root.findByProps({ className: 'gap-1' });
    expect(group.findByType('SourceGroup')).toBe(settled.root.findByType('SourceGroup'));
    expect(group.findByType('GoogleSearchSuggestions')).toBe(searchSuggestions);
    const streaming = render(
      <MessageParts message={{ ...makeMessage('pending'), data: { parts } }} />,
    );
    expect(streaming.root.findAllByType('GoogleSearchSuggestions')).toHaveLength(0);
  });

  test('renders the generated image once without a duplicate Markdown image placeholder', () => {
    const id = '01a0c213-4cfb-741d-807e-624fedfa1ab8';
    const message: MessageListItem = {
      ...makeMessage('success'),
      data: {
        parts: [
          makeFilePart(id, '三国.png', 'image/png'),
          {
            type: 'text',
            text: `![三国名将阵营图](https://preview.cherry.ai/${id})\n\n这张图将三国名将分组。`,
          },
        ],
      },
    };
    const renderer = render(<MessageParts message={message} />);

    expect(renderer.root.findAllByType('GeneratedFileStrip')).toHaveLength(1);
    expect(renderer.root.findByType('MessagePartRenderer').props.part.text).toBe(
      '这张图将三国名将分组。',
    );
    expect(renderer.root.findAllByType('ProcessGroupPart')).toHaveLength(0);
  });

  test('keeps a direct image result at its generation placeholder ratio', () => {
    const message: MessageListItem = {
      ...makeMessage('success'),
      data: { parts: [makeFilePart('file-1', 'result.png', 'image/png')] },
      imageGeneration: { paramValues: { aspectRatio: '16:9' } },
    };
    const renderer = render(<MessageParts message={message} />);

    expect(renderer.root.findByType('GeneratedFileStrip').props.initialImageAspectRatio).toBe(
      16 / 9,
    );
  });

  test.each([
    ['pending', false],
    ['success', true],
    ['error', true],
    ['paused', true],
  ] as const)('status=%s renders settled message results=%p', (status, shouldRenderResults) => {
    const message: MessageListItem = {
      ...makeMessage(status),
      data: {
        parts: [
          { text: 'Hello', type: 'text' },
          makeSourcePart(),
          makeFilePart('file-1', 'report.md'),
        ],
      },
    };
    const renderer = render(<MessageParts message={message} />);

    expect(renderer.root.findAllByType('SourceGroup')).toHaveLength(shouldRenderResults ? 1 : 0);
    expect(renderer.root.findAllByType('GeneratedFileStrip')).toHaveLength(
      shouldRenderResults ? 1 : 0,
    );
  });

  test('folds intermediate text and later tool calls into the timed process', () => {
    const toolPart = (id: string) =>
      ({
        input: {},
        output: {},
        state: 'output-available' as const,
        toolCallId: `call-${id}`,
        toolName: id,
        type: 'dynamic-tool' as const,
      }) as unknown as NonNullable<MessageListItem['data']['parts']>[number];
    const message: MessageListItem = {
      ...makeMessage('success'),
      data: {
        partKeys: ['key-text', 'key-a', 'key-b'],
        parts: [{ text: 'Hello', type: 'text' }, toolPart('a'), toolPart('b')],
      },
    };
    const renderer = render(<MessageParts message={message} />);

    const process = renderer.root.findByType('ProcessGroupPart');
    expect(process.props.items.map((item: { key: string }) => item.key)).toEqual([
      'key-text',
      'key-a',
      'key-b',
    ]);
    expect(renderer.root.findAllByType('MessagePartRenderer')).toHaveLength(0);
  });

  test('folds reasoning and tools before the answer into one timed process group', () => {
    const reasoningPart = { state: 'done' as const, text: 'Reasoning', type: 'reasoning' as const };
    const toolPart = {
      input: {},
      output: {},
      state: 'output-available' as const,
      toolCallId: 'call-a',
      toolName: 'a',
      type: 'dynamic-tool' as const,
    } as unknown as NonNullable<MessageListItem['data']['parts']>[number];
    const message: MessageListItem = {
      ...makeMessage('success'),
      createdAt: '2026-09-02T00:00:00.000Z',
      data: {
        partKeys: ['reasoning-key', 'tool-key', 'text-key'],
        parts: [reasoningPart, toolPart, { text: 'Answer', type: 'text' }],
      },
      stats: {
        runtimeTiming: { startedAt: 1_000, completedAt: 17_000, spans: [] },
      },
    };

    const renderer = render(<MessageParts message={message} />);
    const process = renderer.root.findByType('ProcessGroupPart');

    expect(process.props.items.map((item: { key: string }) => item.key)).toEqual([
      'reasoning-key',
      'tool-key',
    ]);
    expect(process.props.renderMode).toBe('markdown');
    expect(renderer.root.findAllByType('MessagePartRenderer')).toHaveLength(1);
  });

  test('keeps the process and answer mounted when saving replaces live part IDs', () => {
    const reasoningPart = {
      state: 'streaming' as const,
      text: 'Reasoning',
      type: 'reasoning' as const,
    };
    const pendingMessage: MessageListItem = {
      ...makeMessage('pending'),
      data: {
        partKeys: ['reasoning-key', 'text-key'],
        parts: [reasoningPart, { state: 'streaming', text: 'Answer', type: 'text' }],
      },
    };
    const renderer = render(<MessageParts message={pendingMessage} />);

    const process = renderer.root.findByType('ProcessGroupPart');
    expect(process.props.items.map(({ key }: { key: string }) => key)).toEqual(['reasoning-key']);
    const answer = renderer.root.findByType('MessagePartRenderer');
    expect(answer.props.part.type).toBe('text');

    act(() => {
      renderer.update(
        <MessageParts
          message={{
            ...pendingMessage,
            data: {
              partKeys: ['saved-reasoning', 'saved-answer'],
              parts: [
                { ...reasoningPart, state: 'done' },
                { state: 'done', text: 'Answer.', type: 'text' },
              ],
            },
            status: 'success',
          }}
        />,
      );
    });

    expect(renderer.root.findAllByType('ProcessGroupPart')).toHaveLength(1);
    expect(renderer.root.findByType('ProcessGroupPart')).toBe(process);
    expect(renderer.root.findByType('MessagePartRenderer')).toBe(answer);
    expect(answer.props.partId).toBe('saved-answer');
    expect(answer.props.part.text).toBe('Answer.');
    expect(answer.props.isStreaming).toBe(false);
  });

  test.each(['pending', 'success'] as const)(
    'shows a generated image before its explanation exactly once while %s',
    (status) => {
      const message: MessageListItem = {
        ...makeMessage(status),
        data: {
          parts: [
            { text: 'Here it is', type: 'text' },
            makeFilePart('file-1', 'chart.png', 'image/png'),
            { text: 'and a revision', type: 'text' },
          ],
        },
      };
      const renderer = render(<MessageParts message={message} />);
      const rendered = renderer.root.findAll(
        (node) =>
          node.type === 'ProcessGroupPart' ||
          node.type === 'MessagePartRenderer' ||
          node.type === 'GeneratedFileStrip',
      );

      expect(rendered.map((node) => node.type)).toEqual([
        'ProcessGroupPart',
        'GeneratedFileStrip',
        'MessagePartRenderer',
      ]);
      expect(renderer.root.findAllByType('GeneratedFileStrip')).toHaveLength(1);
      expect(renderer.root.findByType('GeneratedFileStrip').props.part).toBe(
        message.data.parts![1],
      );
    },
  );

  test('shows Auto switching reason while waiting before first content and hides once content arrives', () => {
    const switchingMessage: MessageListItem = {
      ...makeMessage('pending'),
      data: { parts: [] },
      switchingModelName: 'GPT-5 Mini',
    };
    const renderer = render(<MessageParts message={switchingMessage} />);
    const pending = renderer.root.findByType('Pending');
    expect(pending.props.reason).toBe('chat.message.switchingModel');
    expect(pending.props.accessibilityLabel).toBe('chat.message.switchingModel');

    act(() => {
      renderer.update(
        <MessageParts
          message={{
            ...switchingMessage,
            data: { parts: [{ type: 'text', text: 'Started' }] },
          }}
        />,
      );
    });
    expect(renderer.root.findAllByType('Pending')).toHaveLength(0);
  });
});

function makeFilePart(fileEntryId: string, filename: string, mediaType = 'text/markdown') {
  return {
    filename,
    mediaType,
    providerMetadata: { cherry: { fileEntryId } },
    type: 'file' as const,
    url: `cherry://file/${fileEntryId}`,
  };
}

function makeSourcePart() {
  return {
    sourceId: 'source-1',
    title: 'Cherry Studio',
    type: 'source-url' as const,
    url: 'https://cherry-ai.com',
  };
}

function render(element: ReactElement): ReactTestRenderer {
  let renderer: ReactTestRenderer | undefined;
  act(() => {
    renderer = create(element);
  });
  if (!renderer) {
    throw new Error('Renderer was not created');
  }
  return renderer;
}

function makeMessage(status: MessageStatus): MessageListItem {
  return {
    data: { parts: [{ text: 'Hello', type: 'text' }] },
    id: 'message-1',
    role: 'assistant',
    status,
  };
}

test('only assistant answers expose a stable text slot while streaming IDs change', () => {
  const pending = makeMessage('pending');
  const renderer = render(<MessageParts message={pending} />);
  const part = () => renderer.root.findByType('MessagePartRenderer').props;
  expect(part().answerKey).toBe('answer:0');
  act(() =>
    renderer.update(
      <MessageParts message={{ ...pending, data: { ...pending.data, partKeys: ['saved'] } }} />,
    ),
  );
  expect(part().answerKey).toBe('answer:0');
  act(() => renderer.update(<MessageParts message={{ ...pending, role: 'user' }} />));
  expect(part().answerKey).toBeUndefined();
});
