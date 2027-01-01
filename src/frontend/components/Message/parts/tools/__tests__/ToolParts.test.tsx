import { TaskCard } from '@cherrystudio/ui/components';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { type ReactElement, type ReactNode, useLayoutEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { MessageDetailText } from '@/frontend/components/MessageDetail';
import type { CherryMessagePart } from '@/shared/data/types/message';

import { toAgentMessageDisplayParts } from '../../../agentParts';
import { MessagePartRenderer } from '../../MessagePartRenderer';
import { partitionMessageParts } from '../../partitionMessageParts';
import { GenericToolPart } from '../GenericToolPart';
import { McpToolPart } from '../McpToolPart';
import { MessageWebSearchContext, useMessageWebSearchStore } from '../MessageWebSearchContext';
import { MetaToolPartRenderer } from '../metaTool/MetaToolPartRenderer';
import { ReadOnlyToolContent } from '../ReadOnlyToolContent';
import { SshToolPart } from '../SshToolPart';
import type { ToolMessagePart } from '../toolPartState';
import { WebSearchToolPart } from '../WebSearchToolPart';

let mockPublishSheet: ((body: ReactNode) => void) | undefined;
const mockRenderWebSearchSummary = jest.fn();

function DetachedSheetHost() {
  const [body, setBody] = useState<ReactNode>(null);
  useLayoutEffect(() => {
    mockPublishSheet = setBody;
    return () => {
      mockPublishSheet = undefined;
    };
  }, []);
  return <View testID="detached-sheet-host">{body}</View>;
}

function MessageSearchRow({
  part,
  parts,
}: {
  part: ToolMessagePart;
  parts: readonly CherryMessagePart[];
}) {
  const store = useMessageWebSearchStore(parts);
  return (
    <MessageWebSearchContext value={store}>
      <MessagePartRenderer isStreaming part={part} />
    </MessageWebSearchContext>
  );
}

const mockMcpAppLauncher = jest.fn((_props: object) => null);
const mockReadToolOutput = jest.fn();
jest.mock('@/frontend/data', () => ({
  useBackendModule: () => ({ readToolOutput: mockReadToolOutput }),
}));
const mockSetStringAsync = jest.fn().mockResolvedValue(true);
const mockToastShow = jest.fn();
const mockPreviewImage = jest.fn();
jest.mock('@/frontend/appShell/filePreview', () => ({
  useInlineImagePreview: () => (url: string) => mockPreviewImage(url),
}));

jest.mock('@/frontend/hooks/ssh', () => ({
  sshErrorLabel: () => 'ssh.error.command',
}));

jest.mock('@/frontend/components/McpApp', () => ({
  McpAppLauncher: (props: object) => mockMcpAppLauncher(props),
  McpAppConversationBridge: ({ children }: { children: ReactNode }) => children,
  useMcpAppConversation: () => null,
}));

jest.mock('../../CodePart', () => ({ CodePart: () => null }));
jest.mock('../../CompactPart', () => ({ CompactPart: () => null }));
jest.mock('../../CompactionAnchorPart', () => ({ CompactionAnchorPart: () => null }));
jest.mock('../../ErrorPart', () => ({ ErrorPart: () => null }));
jest.mock('../../FilePart', () => ({ FilePart: () => null }));
jest.mock('../../PendingImagePart', () => ({ PendingImagePart: () => null }));
jest.mock('../../ReasoningPart', () => ({ ReasoningPart: () => null }));
jest.mock('../../SourceUrlPart', () => ({ SourceUrlPart: () => null }));
jest.mock('../../TextPart', () => ({ TextPart: () => null }));
jest.mock('../../TranslationPart', () => ({ TranslationPart: () => null }));
jest.mock('../../UnknownPart', () => ({ UnknownPart: () => null }));

jest.mock('../DesktopTaskPipPart', () => ({ DesktopTaskPipPart: () => null }));
jest.mock('../AgentManagementToolPart', () => ({ AgentManagementToolPart: () => null }));
jest.mock('../SkillToolPart', () => ({ SkillToolPart: () => null }));

jest.mock('@/frontend/data/hooks', () => ({ usePreference: () => [0] }));

jest.mock('expo-clipboard', () => ({ setStringAsync: (text: string) => mockSetStringAsync(text) }));
jest.mock('@cherrystudio/app-icons/icons/copy', () => jest.requireActual('react-native').View);

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

jest.mock('@/frontend/components/MarkdownText', () => {
  const { View: MockView } = jest.requireActual('react-native');

  return {
    MarkdownText: (props: Record<string, unknown>) => (
      <MockView {...props} testID="mock-markdown-text" />
    ),
  };
});

jest.mock('@test/cherry-ui/image', () => jest.requireActual('@test/cherry-ui').forward('Image'));
jest.mock('@test/cherry-ui/background-press-root', () =>
  jest.requireActual('@test/cherry-ui').forward('BackgroundPressExclusion'),
);
jest.mock('@test/cherry-ui/tactile-pressable', () =>
  jest.requireActual('@test/cherry-ui').forward('TactilePressable'),
);

jest.mock('@cherrystudio/ui/components', () => {
  const React = jest.requireActual('react');
  const { Text: MockText, View: MockView } = jest.requireActual('react-native');
  const isValueRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);
  const hasValue = (value: unknown) =>
    value !== undefined &&
    value !== null &&
    (!isValueRecord(value) || Object.keys(value).length > 0);
  const formatValue = (value: unknown) =>
    typeof value === 'string' ? value : JSON.stringify(value, null, 2);
  function BottomSheet({ children, detached }: { children: ReactNode; detached: boolean }) {
    React.useLayoutEffect(() => {
      const publish = mockPublishSheet;
      if (!detached || !publish) return;
      publish(children);
      return () => publish(null);
    }, [children, detached]);
    return detached ? null : children;
  }

  const Tool = ({
    children,
    detailTitle,
    testID,
    ...props
  }: {
    children: ReactNode;
    detailTitle?: string;
    testID: string;
    title: string;
  }) => {
    const [isOpen, setIsOpen] = React.useState(false);
    const isWebSearch = testID === 'web-search-tool-part';
    if (isWebSearch) mockRenderWebSearchSummary();

    return (
      <>
        <MockView {...props} onPress={() => setIsOpen(true)} testID={`${testID}-trigger`} />
        {isOpen ? (
          <BottomSheet detached={isWebSearch && Boolean(mockPublishSheet)}>
            <MockView
              onClose={() => setIsOpen(false)}
              testID={`${testID}-detail`}
              title={detailTitle ?? props.title}
            >
              {children}
            </MockView>
          </BottomSheet>
        ) : null}
      </>
    );
  };

  return {
    DocumentReader: jest.requireActual('@cherrystudio/ui/components').DocumentReader,

    TaskCard: jest.requireActual('@cherrystudio/ui/components').TaskCard,

    Citation: jest.requireActual('@cherrystudio/ui/components').Citation,

    Glyph: jest.requireActual('@cherrystudio/ui/components').Glyph,

    AttachmentImage: () => null,
    FilePlaceholder: Object.assign(() => null, { Attachment: () => null, List: () => null }),

    Typography: jest.requireActual('@cherrystudio/ui/components').Typography,
    ContentState: {
      Loading: () => <MockView testID="tool-output-loading" />,
      Error: (props: object) => <MockView {...props} testID="tool-output-error" />,
    },
    BackgroundPressExclusion: (props: object) => React.createElement(MockView, props),
    Button: ({ children, ...props }: { children: ReactNode }) => (
      <MockView {...props}>
        <MockText>{children}</MockText>
      </MockView>
    ),
    CodeBlock: ({
      code,
      copyLabel,
      copyTestID,
      onCopy,
      title,
      ...props
    }: {
      code: string;
      copyLabel: string;
      copyTestID?: string;
      onCopy: (code: string) => void;
      title: string;
    }) => (
      <MockView {...props} code={code} testID="mock-code-block">
        <MockText>{title}</MockText>
        <MockView
          accessibilityHint={title}
          accessibilityLabel={copyLabel}
          onPress={() => onCopy(code)}
          testID={copyTestID}
        />
      </MockView>
    ),
    useToast: () => ({ toast: { show: mockToastShow } }),
    formatMessagePartValue: formatValue,
    hasMessagePartValue: hasValue,
    Image: (props: Record<string, unknown>) => <MockView {...props} />,
    TactilePressable: jest.requireActual('react-native').Pressable,
    MessagePart: {
      Status: MockView,
      Section: ({
        title,
        action,
        children,
        ...props
      }: {
        title: string;
        action?: ReactNode;
        children: ReactNode;
      }) => (
        <MockView {...props}>
          <MockText>{title}</MockText>
          {action}
          {children}
        </MockView>
      ),
      SectionBody: ({ children }: { children: ReactNode }) => <MockView>{children}</MockView>,
      TextBody: ({ value }: { value: string }) => (
        <MockView testID="mock-text-body" value={value}>
          <MockText>{value}</MockText>
        </MockView>
      ),
      SectionTitle: ({ title }: { title: string }) => <MockText>{title}</MockText>,
      Source: ({ label }: { label: string }) => <MockText>{label}</MockText>,
      TextSection: ({ title, value, ...props }: { title: string; value: string }) => (
        <MockView {...props}>
          <MockText>{title}</MockText>
          <MockText>{value}</MockText>
        </MockView>
      ),
      Tool,
      ValueSection: ({ title, value }: { title: string; value: unknown }) =>
        hasValue(value) ? (
          <MockView>
            <MockText>{title}</MockText>
            <MockText>{formatValue(value)}</MockText>
          </MockView>
        ) : null,
    },
  };
});

describe('tool message detail sheets', () => {
  let renderer: ReactTestRenderer | undefined;
  afterEach(async () => {
    await act(async () => renderer?.unmount());
    renderer = undefined;
    mockSetStringAsync.mockClear();
    mockToastShow.mockClear();
  });

  it.each([
    ['page', 'unchanged'],
    ['unavailable', 'unavailable'],
  ])(
    'shows a settled browser outcome (%s) without exposing page or request data',
    async (status, outcome) => {
      const part = makeToolPart({
        toolName: 'browser_use',
        input: { command: { action: 'search', text: 'private query' } },
        output: {
          status,
          ...(status === 'page' ? { outcome } : {}),
          title: 'private title',
          site: 'https://private.example',
        },
      });
      await render(<MessagePartRenderer isStreaming={false} part={part} />);
      expect(findText('browser.action.search · browser.result.' + outcome)).toHaveLength(1);
      expect(findByTestID('browser-receipt').props.onPress).toBeUndefined();
      expect(JSON.stringify(renderer?.toJSON())).not.toContain('private');
    },
  );

  it.each([
    {
      state: 'output-error' as const,
      errorCode: 'browser_isolation_unavailable',
      errorText: 'private native message',
      expected: 'browser.result.isolationUnavailable',
    },
    {
      state: 'output-error' as const,
      errorCode: 'browser_open_failed',
      errorText: 'private native message',
      expected: 'chat.tool.callError',
    },
    {
      state: 'output-available' as const,
      output: {
        status: 'error',
        error: { code: 'browser_isolation_unavailable', message: 'private native message' },
      },
      expected: 'browser.result.isolationUnavailable',
    },
  ])(
    'maps browser error receipts safely ($state -> $expected)',
    async ({ state, errorCode, errorText, output, expected }) => {
      const part = makeToolPart({
        toolName: 'browser_open',
        input: { url: 'https://private.example', purpose: 'private purpose' },
        state,
        ...(errorCode ? { errorCode } : {}),
        ...(errorText ? { errorText } : {}),
        ...(output ? { output } : {}),
      });
      await render(<MessagePartRenderer isStreaming={false} part={part} />);
      expect(findText(`browser.open · ${expected}`)).toHaveLength(1);
      expect(JSON.stringify(renderer?.toJSON())).not.toContain('private');
    },
  );

  it('opens generic tool details from the message status row', async () => {
    await render(
      <GenericToolPart
        part={makeToolPart({
          input: { expression: '1 + 1' },
          output: { value: 2 },
          title: 'Calculator',
          toolName: 'calculator',
        })}
      />,
    );

    expect(findAllByTestID('tool-part-detail')).toHaveLength(0);

    await act(async () => {
      findByTestID('tool-part-trigger').props.onPress();
    });

    expect(findByTestID('tool-part-trigger').props.statusText).toBeUndefined();
    const detail = findByTestID('tool-part-detail');
    expect(detail.props.title).toBe('Calculator');
    expect(textIndex('chat.tool.output')).toBeLessThan(textIndex('chat.tool.arguments'));

    await act(async () => {
      detail.props.onClose();
    });

    expect(findAllByTestID('tool-part-detail')).toHaveLength(0);
  });

  it('shows a generic tool name without a tool prefix', async () => {
    await render(<GenericToolPart part={makeToolPart({ toolName: 'calculator' })} />);

    expect(findByTestID('tool-part-trigger').props.title).toBe('calculator');
  });

  it.each([
    ['query_data', 'Duplicate header.'],
    ['library_authorize_file', 'File version is stale.'],
    ['create_workspace_folder', 'A new folder name is required.'],
  ])(
    'flags a rejected %s call and keeps the error in its detail sheet',
    async (toolName, message) => {
      const part = makeToolPart({
        toolName,
        toolRef: { source: 'builtin', capabilityId: toolName },
        output: { status: 'error', message },
      });
      await render(<GenericToolPart part={part} />);
      const trigger = findByTestID('tool-part-trigger');
      expect(trigger.props).toMatchObject({
        statusText: 'chat.tool.callError',
        statusTone: 'danger',
      });
      await act(async () => trigger.props.onPress());
      expect(findByTestID('mock-code-block').props.code).toContain(message);
    },
  );

  it('leaves an unrelated tool with a matching name and payload alone', async () => {
    const part = makeToolPart({
      toolName: 'query_data',
      output: { status: 'error', message: 'External data' },
    });
    await render(<GenericToolPart part={part} />);
    expect(findByTestID('tool-part-trigger').props.statusText).toBeUndefined();
  });

  it('shows a saved file error from the summary without loading the full result', async () => {
    const part = makeToolPart({
      toolName: 'read_archive',
      toolRef: { source: 'builtin', capabilityId: 'read_archive' },
      deferredToolResult: {
        sessionId: 's',
        messageId: 'm',
        toolCallId: 'call-1',
        partId: 'p',
        byteLength: 40000,
      },
      output: { status: 'error' },
    });
    mockReadToolOutput.mockClear();
    await render(<GenericToolPart part={part} />);
    expect(findByTestID('tool-part-trigger').props.statusText).toBe('chat.tool.callError');
    expect(mockReadToolOutput).not.toHaveBeenCalled();
  });

  it('renders structured generic output as a highlighted JSON block', async () => {
    await render(
      <GenericToolPart part={makeToolPart({ output: { answer: 42 }, toolName: 'calculator' })} />,
    );

    await act(async () => {
      findByTestID('tool-part-trigger').props.onPress();
    });

    expect(findByTestID('mock-code-block').props).toMatchObject({
      code: '{\n  "answer": 42\n}',
      language: 'json',
    });
  });

  it('mounts the entire JSON only when opened and offers one full-output copy action', async () => {
    const output = { body: 'x'.repeat(5_000), tail: 'must remain copyable' };
    await render(<GenericToolPart part={makeToolPart({ output, toolName: 'calculator' })} />);
    expect(findAllByTestID('mock-code-block')).toHaveLength(0);
    expect(mockSetStringAsync).not.toHaveBeenCalled();

    await act(async () => {
      findByTestID('tool-part-trigger').props.onPress();
    });

    const code = findByTestID('mock-code-block').props.code as string;
    expect(code).toBe(JSON.stringify(output, null, 2));
    expect(code).toContain('must remain copyable');
    // findByProps throws when more than one outermost element carries the ID.
    expect(() => findByTestID('tool-result-copy-full-text')).not.toThrow();

    await act(async () => {
      findByTestID('tool-result-copy-full-text').props.onPress();
    });

    expect(mockSetStringAsync).toHaveBeenCalledWith(JSON.stringify(output, null, 2));
    expect(mockToastShow).toHaveBeenCalledWith({ label: 'chat.tool.copied', variant: 'success' });
    expect(findByTestID('mock-code-block').props.code).toBe(code);
  });

  it('reports clipboard failures while leaving the complete text readable', async () => {
    mockSetStringAsync.mockRejectedValueOnce(new Error('Clipboard unavailable'));
    await render(
      <GenericToolPart
        part={makeToolPart({ output: 'x'.repeat(5_000), toolName: 'calculator' })}
      />,
    );
    await act(async () => {
      findByTestID('tool-part-trigger').props.onPress();
    });
    await act(async () => {
      findByTestID('tool-result-copy-full-text').props.onPress();
    });

    expect(mockToastShow).toHaveBeenCalledWith({
      label: 'chat.tool.copyFailed',
      variant: 'danger',
    });
    expect(findText('x'.repeat(5_000))).toHaveLength(1);
  });

  it('keeps later MCP blocks readable and copies the entire result', async () => {
    const first = 'log entry\r\n'.repeat(5_000);
    const json = { tail: 'b'.repeat(5_000) };
    await render(
      <McpToolPart
        part={makeToolPart({
          toolName: 'mcp__example__read',
          output: {
            content: [
              { type: 'text', text: first },
              { type: 'text', text: JSON.stringify(json) },
              { type: 'text', text: 'Final block\n\n' },
            ],
          },
        })}
      />,
    );
    await act(async () => findByTestID('mcp-tool-part-trigger').props.onPress());
    expect(findText(first)).toHaveLength(1);
    expect(findAllByTestID('mock-text-body').map((body) => body.props.value)).toEqual([
      first,
      'Final block\n\n',
    ]);
    expect(findByTestID('mock-code-block').props.code).toBe(JSON.stringify(json, null, 2));
    expect(findText('Final block\n\n')).toHaveLength(1);
    await act(async () => findByTestID('tool-result-copy-full-text').props.onPress());
    expect(mockSetStringAsync).toHaveBeenCalledWith(
      [first, JSON.stringify(json, null, 2), 'Final block\n\n'].join('\n\n'),
    );
  });

  it('keeps body rendering separate from exact-source copy for long diagnostic text', async () => {
    const value = `${'diagnostic line\r\n'.repeat(5_000)}尾部😀\n\n`;
    await render(
      <MessageDetailText copyTestID="diagnostic-copy" title="Diagnostic" value={value} />,
    );

    expect(findByTestID('mock-text-body').props.value).toBe(value);
    await act(async () => findByTestID('diagnostic-copy').props.onPress());
    expect(mockSetStringAsync).toHaveBeenCalledWith(value);
  });

  it('renders and copies all arguments beyond the old preview limit', async () => {
    const input = { prompt: '文'.repeat(5_000), refs: ['audio-1'] };
    await render(
      <GenericToolPart
        part={makeToolPart({ input, state: 'input-available', toolName: 'analyze_media' })}
      />,
    );
    await act(async () => findByTestID('tool-part-trigger').props.onPress());

    const code = findByTestID('mock-code-block').props.code as string;
    expect(code).toBe(JSON.stringify(input, null, 2));
    expect(code).toContain('audio-1');
    const copy = renderer!.root
      .findAllByType(View)
      .find((node) => node.props.accessibilityHint === 'chat.tool.arguments');
    await act(async () => copy!.props.onPress());
    expect(mockSetStringAsync).toHaveBeenCalledWith(JSON.stringify(input, null, 2));
    expect(findByTestID('mock-code-block').props.code).toBe(code);
  });

  it('offers a copy action for short output', async () => {
    await render(
      <GenericToolPart
        part={makeToolPart({ output: 'A readable response.', toolName: 'analyze_media' })}
      />,
    );
    await act(async () => findByTestID('tool-part-trigger').props.onPress());
    await act(async () => findByTestID('tool-result-copy-full-text').props.onPress());
    expect(mockSetStringAsync).toHaveBeenCalledWith('A readable response.');
  });

  it('maps a processing generic tool to the shared running state', async () => {
    await render(
      <GenericToolPart part={makeToolPart({ state: 'input-available', toolName: 'calculator' })} />,
    );

    const trigger = findByTestID('tool-part-trigger');
    expect(trigger.props.state).toBe('running');
    expect(trigger.props.statusText).toBe('chat.tool.inputReady');
  });

  it('keeps the web fetch action free of implementation details', async () => {
    await render(
      <WebSearchToolPart
        part={makeToolPart({
          input: { urls: ['https://www.goldprice.org/gold-price.html'] },
          state: 'input-available',
          toolName: 'web_fetch',
        })}
      />,
    );

    expect(findByTestID('web-search-tool-part-trigger').props.title).toBe(
      'chat.builtinTool.web.fetch',
    );
    expect(findByTestID('web-search-tool-part-trigger').props.statusText).toBe(
      'chat.webSearch.fetching',
    );
  });

  it('presents fetched pages as bounded source cards instead of raw JSON', async () => {
    await render(
      <WebSearchToolPart
        part={makeToolPart({
          toolName: 'web_fetch',
          output: [
            {
              id: 'page-1',
              title: 'Article',
              url: 'https://example.com/article',
              content: '文'.repeat(4_000),
              truncated: true,
            },
          ],
        })}
      />,
    );
    await act(async () => {
      findByTestID('web-search-tool-part-trigger').props.onPress();
    });

    expect(findByTestID('web-search-tool-part-detail').props.title).toBe(
      'chat.webSearch.fetchDetailTitle',
    );
    expect(findText('Article')).toHaveLength(1);
    expect(findText(`${'文'.repeat(299)}…`)[0].props.numberOfLines).toBe(3);
    expect(findAllByTestID('mock-markdown-text')).toHaveLength(0);
  });

  it('preserves failed fetch details rather than presenting an empty result list', async () => {
    await render(
      <WebSearchToolPart
        part={makeToolPart({
          toolName: 'web_fetch',
          output: { status: 'error', message: 'Provider is unavailable', retryable: false },
        })}
      />,
    );
    expect(findByTestID('web-search-tool-part-trigger').props.statusTone).toBe('danger');
    expect(findByTestID('web-search-tool-part-trigger').props.statusText).toBe(
      'chat.tool.callError',
    );
    await act(async () => {
      findByTestID('web-search-tool-part-trigger').props.onPress();
    });

    expect(findText('Provider is unavailable')).toHaveLength(1);
    expect(findText('chat.webSearch.noResults')).toHaveLength(0);
  });

  it('opens MCP tool details with the server and tool name', async () => {
    await render(
      <McpToolPart
        part={makeToolPart({
          input: { query: 'Cherry Studio' },
          output: { content: [{ text: 'Search result', type: 'text' }] },
          toolMetadata: {
            cherry: { tool: { serverName: 'Exa', type: 'mcp' } },
          },
          toolName: 'mcp__exa__search',
        })}
      />,
    );

    expect(findAllByTestID('mcp-tool-part-detail')).toHaveLength(0);

    await act(async () => {
      findByTestID('mcp-tool-part-trigger').props.onPress();
    });

    expect(findByTestID('mcp-tool-part-trigger').props.statusText).toBeUndefined();
    expect(findByTestID('mcp-tool-part-detail').props.title).toBe('Exa: search');
    expect(textIndex('chat.mcpTool.response')).toBeLessThan(textIndex('chat.mcpTool.arguments'));
  });

  it('opens web search results in the shared tool detail sheet', async () => {
    await render(
      <WebSearchToolPart
        part={makeToolPart({
          input: { query: 'Cherry Studio' },
          output: {
            results: [{ id: 'result-1', title: 'Cherry Studio', url: 'https://cherry-ai.com' }],
          },
          toolName: 'builtin_web_search',
        })}
      />,
    );

    const trigger = findByTestID('web-search-tool-part-trigger');
    expect(trigger.props.title).toBe('chat.builtinTool.web.search');
    expect(trigger.props.statusText).toBe('chat.webSearch.resultCount');
    expect(findAllByTestID('web-search-tool-part-detail')).toHaveLength(0);

    await act(async () => {
      trigger.props.onPress();
    });

    expect(findByTestID('web-search-tool-part-detail').props.title).toBe(
      'chat.webSearch.detailTitle',
    );
    expect(findText('Cherry Studio')).not.toHaveLength(0);
  });

  it('enriches an opened sheet outside the message row and refreshes it as the message streams', async () => {
    const readContent = jest.fn(() => undefined);
    const part = makeToolPart({
      toolName: 'builtin_web_search',
      output: {
        results: [
          {
            id: 'result-1',
            url: 'https://cherry-ai.com',
            get content() {
              return readContent();
            },
          },
          { id: 'invalid', url: 'invalid' },
        ],
      },
    });
    const draw = (text: string, title: string) => (
      <>
        <MessageSearchRow
          part={part}
          parts={[
            part,
            makeToolPart({
              toolName: 'web_fetch',
              output: { url: 'https://cherry-ai.com', title },
            }),
            { type: 'text', text },
          ]}
        />
        <DetachedSheetHost />
      </>
    );
    await render(draw('First source context [cite:result-1]', 'Fetched page title'));
    const closedSummaryRenders = mockRenderWebSearchSummary.mock.calls.length;
    await act(async () =>
      renderer!.update(draw('Latest source context [cite:result-1]', 'Fetched page title')),
    );
    expect(readContent).not.toHaveBeenCalled();
    expect(mockRenderWebSearchSummary).toHaveBeenCalledTimes(closedSummaryRenders);

    await act(async () => findByTestID('web-search-tool-part-trigger').props.onPress());
    expect(
      findByTestID('detached-sheet-host').findByProps({ testID: 'web-search-tool-part-detail' }),
    ).toBeDefined();
    expect(findText('Latest source context')).toHaveLength(1);
    expect(findText('Fetched page title')).toHaveLength(1);

    await act(async () =>
      renderer!.update(draw('Updated source context [cite:result-1]', 'Updated page title')),
    );
    expect(findText('Updated source context')).toHaveLength(1);
    expect(findText('Updated page title')).toHaveLength(1);

    await act(async () => findByTestID('web-search-tool-part-detail').props.onClose());
    readContent.mockClear();
    await act(async () => renderer!.update(draw('More streamed text', 'Another title')));
    expect(findAllByTestID('web-search-tool-part-detail')).toHaveLength(0);
    expect(readContent).not.toHaveBeenCalled();
  });

  it('enriches the reply editor detail from its standalone parts snapshot', async () => {
    const part = makeToolPart({
      toolName: 'builtin_web_search',
      output: { results: [{ id: 'result-1', url: 'https://cherry-ai.com' }] },
    });
    const draw = (text: string) => (
      <>
        <MessagePartRenderer
          isStreaming={false}
          messageParts={[part, { type: 'text', text }]}
          part={part}
        />
        <DetachedSheetHost />
      </>
    );
    await render(draw('Restored excerpt [cite:result-1]'));
    await act(async () => findByTestID('web-search-tool-part-trigger').props.onPress());
    expect(findText('Restored excerpt')).toHaveLength(1);

    await act(async () => renderer!.update(draw('Edited excerpt [cite:result-1]')));
    expect(findText('Edited excerpt')).toHaveLength(1);
  });

  it('keeps the searching label while using the shared running state', async () => {
    await render(
      <WebSearchToolPart
        part={makeToolPart({
          input: { query: 'Cherry Studio' },
          state: 'input-available',
          toolName: 'builtin_web_search',
        })}
      />,
    );

    const trigger = findByTestID('web-search-tool-part-trigger');
    expect(trigger.props.state).toBe('running');
    expect(trigger.props.statusText).toBe('chat.webSearch.searching');
  });

  it.each([
    ['tool_search', 'chat.metaToolSearch.title', 'chat.metaToolSearch.noResults'],
    ['tool_describe', 'chat.metaToolInspect.title', 'browser.open_url'],
    ['tool_inspect', 'chat.metaToolInspect.title', 'browser.open_url'],
    ['tool_call', 'chat.metaToolInvoke.title', 'browser.open_url'],
    ['tool_invoke', 'chat.metaToolInvoke.title', 'browser.open_url'],
    ['tool_exec', 'chat.metaToolExec.title', undefined],
  ])('shows concise information for %s', async (toolName, expectedTitle, expectedStatus) => {
    await render(
      <MetaToolPartRenderer
        part={makeToolPart({
          input: { name: 'browser.open_url', namespace: 'browser', query: 'open url' },
          title: 'Title with parameters',
          toolName,
        })}
      />,
    );

    expect(findByTestID('meta-tool-part-trigger').props.title).toBe(expectedTitle);
    expect(findByTestID('meta-tool-part-trigger').props.statusText).toBe(expectedStatus);

    await act(async () => {
      findByTestID('meta-tool-part-trigger').props.onPress();
    });

    expect(findByTestID('meta-tool-part-detail').props.title).toBe(expectedTitle);
  });

  it('does not expose unresolved tool_call parameters', async () => {
    await render(
      <MetaToolPartRenderer
        part={makeToolPart({
          input: { name: 'missing.tool', params: { secret: 'must-not-render' } },
          state: 'output-error',
          toolName: 'tool_call',
        })}
      />,
    );

    await act(async () => {
      findByTestID('meta-tool-part-trigger').props.onPress();
    });

    expect(findText('must-not-render')).toHaveLength(0);
  });

  it.each([
    [
      'audio',
      { content: [{ data: 'AAAA', mimeType: 'audio/mp3', type: 'audio' }] },
      'chat.mcpTool.audioUnavailable',
    ],
    [
      'resource text',
      { content: [{ resource: { text: 'resource body' }, type: 'resource' }] },
      'resource body',
    ],
    [
      'blob resource',
      {
        content: [
          {
            resource: { blob: 'AAAA', mimeType: 'application/pdf', uri: 'file://doc' },
            type: 'resource',
          },
        ],
      },
      'chat.mcpTool.resourceUnavailable',
    ],
    [
      'resource link',
      {
        content: [{ mimeType: 'text/html', type: 'resource_link', uri: 'https://example.com' }],
      },
      'chat.mcpTool.resourceLink',
    ],
  ])('renders %s output instead of reporting no output', async (_name, output, expectedText) => {
    await render(
      <McpToolPart
        part={makeToolPart({
          output,
          toolName: 'mcp__exa__search',
        })}
      />,
    );

    await act(async () => {
      findByTestID('mcp-tool-part-trigger').props.onPress();
    });

    expect(findText(expectedText)).toHaveLength(1);
    expect(findText('chat.mcpTool.noOutput')).toHaveLength(0);
  });

  it('renders unknown MCP content as formatted JSON code', async () => {
    await render(
      <McpToolPart
        part={makeToolPart({
          output: { content: [{ payload: { value: 1 }, type: 'future' }] },
          toolName: 'mcp__exa__search',
        })}
      />,
    );

    await act(async () => {
      findByTestID('mcp-tool-part-trigger').props.onPress();
    });

    expect(findByTestID('mock-code-block').props.code).toBe(
      '{\n  "payload": {\n    "value": 1\n  },\n  "type": "future"\n}',
    );
  });

  it('surfaces MCP-declared errors in the completed tool status', async () => {
    await render(
      <McpToolPart
        part={makeToolPart({
          output: {
            content: [{ text: 'Invalid query', type: 'text' }],
            isError: true,
          },
          toolName: 'mcp__exa__search',
        })}
      />,
    );

    expect(findByTestID('mcp-tool-part-trigger').props.statusText).toBe('chat.mcpTool.callError');
    expect(findByTestID('mcp-tool-part-trigger').props.statusTone).toBe('danger');
  });

  it('previews image output on press without an empty text body', async () => {
    await render(
      <McpToolPart
        part={makeToolPart({
          output: { content: [{ data: 'AAAA', mimeType: 'image/png', type: 'image' }] },
          toolName: 'mcp__exa__search',
        })}
      />,
    );

    await act(async () => {
      findByTestID('mcp-tool-part-trigger').props.onPress();
    });

    const images =
      renderer?.root
        .findAllByType(View)
        .filter((node) => node.props.source === 'data:image/png;base64,AAAA') ?? [];
    expect(images).toHaveLength(1);
    expect(mockPreviewImage).not.toHaveBeenCalled();
    const preview = renderer!.root.findByProps({
      accessibilityRole: 'imagebutton',
      accessibilityLabel: 'chat.attachments.image',
    });
    act(() => preview.props.onPress());
    expect(mockPreviewImage).toHaveBeenCalledWith('data:image/png;base64,AAAA');
    expect(findText('')).toHaveLength(0);
    expect(findText('chat.mcpTool.response')).toHaveLength(1);
  });

  it('shares one pending preview across images in the same tool result', async () => {
    await render(
      <McpToolPart
        part={makeToolPart({
          output: {
            content: [
              { data: 'AAAA', mimeType: 'image/png', type: 'image' },
              { data: 'BBBB', mimeType: 'image/png', type: 'image' },
            ],
          },
          toolName: 'mcp__exa__search',
        })}
      />,
    );
    await act(async () => findByTestID('mcp-tool-part-trigger').props.onPress());
    const images = renderer!.root.findAllByType(TaskCard.Preview);
    expect(images).toHaveLength(2);
    expect(images[0].props.onPress).toBe(images[1].props.onPress);
  });

  it('shows the original tool_search error in details', async () => {
    await render(
      <MetaToolPartRenderer
        part={makeToolPart({
          errorText: 'Registry request timed out',
          state: 'output-error',
          toolName: 'tool_search',
        })}
      />,
    );

    await act(async () => {
      findByTestID('meta-tool-part-trigger').props.onPress();
    });

    expect(findText('Registry request timed out')).toHaveLength(1);
  });

  it.each([
    ['tool_schema_not_inspected', 'chat.metaToolInvoke.schemaRequired'],
    ['tool_input_invalid', 'chat.metaToolInvoke.invalidInput'],
  ])('translates %s without showing the model-only signature', async (errorCode, messageKey) => {
    const errorText = 'Invalid arguments. Expected signature: declare function tool_call(...)';
    await render(
      <MetaToolPartRenderer
        part={makeToolPart({ errorCode, errorText, state: 'output-error', toolName: 'tool_call' })}
      />,
    );

    await act(async () => {
      findByTestID('meta-tool-part-trigger').props.onPress();
    });

    expect(findText(messageKey)).toHaveLength(1);
    expect(findText(errorText)).toHaveLength(0);
  });

  it.each([
    { loaded: ['open_url', 'screenshot'] },
    {
      matchedNamespaces: [
        { namespace: 'browser', tools: [{ name: 'open_url' }, { name: 'screenshot' }] },
      ],
    },
  ])('renders current and historical tool_search matches as separate rows: %j', async (output) => {
    await render(
      <MetaToolPartRenderer
        part={makeToolPart({
          input: { namespace: 'browser', query: 'open url' },
          output,
          toolName: 'tool_search',
        })}
      />,
    );

    await act(async () => {
      findByTestID('meta-tool-part-trigger').props.onPress();
    });

    expect(
      renderer?.root
        .findAllByType(View)
        .filter((node) => node.props.testID === 'meta-tool-search-result'),
    ).toHaveLength(2);
    expect(findText('chat.metaToolSearch.noResults')).toHaveLength(0);
  });

  it('uses code typography for a structured tool_invoke response', async () => {
    await render(
      <MetaToolPartRenderer
        part={makeToolPart({
          output: { format: 'png', ok: true },
          toolName: 'tool_invoke',
        })}
      />,
    );

    await act(async () => {
      findByTestID('meta-tool-part-trigger').props.onPress();
    });

    expect(renderer?.root.findByProps({ variant: 'code' })).toBeDefined();
  });

  it('marks failures as dangerous and denials as warnings', async () => {
    await render(
      <GenericToolPart
        part={makeToolPart({
          errorText: 'Timed out',
          state: 'output-error',
          title: 'Failed tool',
          toolName: 'failed_tool',
        })}
      />,
    );

    expect(findByTestID('tool-part-trigger').props.statusText).toBe('chat.tool.callError');
    expect(findByTestID('tool-part-trigger').props.statusTone).toBe('danger');

    await act(async () => {
      renderer?.update(
        <McpToolPart
          part={makeToolPart({
            errorText: 'Timed out',
            state: 'output-error',
            toolName: 'mcp__exa__search',
          })}
        />,
      );
    });

    expect(findByTestID('mcp-tool-part-trigger').props.statusText).toBe('chat.mcpTool.callError');
    expect(findByTestID('mcp-tool-part-trigger').props.statusTone).toBe('danger');

    await act(async () => {
      renderer?.update(
        <GenericToolPart
          part={makeToolPart({
            approval: { approved: false, id: 'approval-1' },
            state: 'approval-responded',
            title: 'Denied tool',
            toolName: 'denied_tool',
          })}
        />,
      );
    });

    expect(findByTestID('tool-part-trigger').props.statusText).toBe('chat.tool.runDenied');
    expect(findByTestID('tool-part-trigger').props.statusTone).toBe('warning');

    await act(async () => {
      renderer?.update(
        <McpToolPart
          part={makeToolPart({
            state: 'output-denied',
            toolName: 'mcp__exa__search',
          })}
        />,
      );
    });

    expect(findByTestID('mcp-tool-part-trigger').props.statusText).toBe('chat.mcpTool.runDenied');
    expect(findByTestID('mcp-tool-part-trigger').props.statusTone).toBe('warning');

    await act(async () => {
      renderer?.update(
        <MetaToolPartRenderer
          part={makeToolPart({
            errorText: 'Timed out',
            state: 'output-error',
            toolName: 'tool_invoke',
          })}
        />,
      );
    });

    expect(findByTestID('meta-tool-part-trigger').props.statusText).toBe('chat.tool.callError');
    expect(findByTestID('meta-tool-part-trigger').props.statusTone).toBe('danger');

    await act(async () => {
      renderer?.update(
        <MetaToolPartRenderer
          part={makeToolPart({
            state: 'output-denied',
            toolName: 'tool_invoke',
          })}
        />,
      );
    });

    expect(findByTestID('meta-tool-part-trigger').props.statusText).toBe('chat.tool.runDenied');
    expect(findByTestID('meta-tool-part-trigger').props.statusTone).toBe('warning');
  });

  async function render(element: ReactElement) {
    await act(async () => {
      renderer = create(element);
    });
  }

  function findByTestID(testID: string) {
    if (!renderer) {
      throw new Error('Renderer was not created');
    }
    return renderer.root.findByProps({ testID });
  }

  function findAllByTestID(testID: string) {
    // Count the mocked View once, excluding its native host with the same testID.
    return renderer?.root.findAllByType(View).filter((node) => node.props.testID === testID) ?? [];
  }

  function findText(text: string) {
    return renderer?.root.findAllByType(Text).filter((node) => node.props.children === text) ?? [];
  }

  function textIndex(text: string) {
    return (
      renderer?.root.findAllByType(Text).findIndex((node) => node.props.children === text) ?? -1
    );
  }
});

function makeToolPart(overrides: Record<string, unknown>): ToolMessagePart {
  return {
    input: {},
    output: {},
    state: 'output-available',
    toolCallId: 'call-1',
    type: 'dynamic-tool',
    ...overrides,
  } as unknown as ToolMessagePart;
}

it('shows literal command and output across command tool variants, including failed JSON error text', async () => {
  const command = 'printf "hello"\nexit 7';
  const output = 'hello\n';
  let renderer!: ReactTestRenderer;
  await act(async () => {
    renderer = create(
      <ReadOnlyToolContent
        name="commandExecution"
        input={{ command }}
        output={JSON.stringify({ type: 'commandExecution', aggregatedOutput: output, exitCode: 7 })}
        failed
      />,
    );
  });
  expect(
    renderer.root
      .findAllByType(View)
      .filter(({ props }) => props.testID === 'mock-code-block')
      .map(({ props }) => ({ code: props.code, language: props.language })),
  ).toEqual([
    { code: output, language: undefined },
    { code: command, language: 'bash' },
  ]);
  expect(renderer.root.findByProps({ testID: 'mock-text-body' }).props.value).toBe(
    'ssh.command.exit',
  );

  await act(async () => {
    renderer.update(
      <ReadOnlyToolContent
        name="pwsh"
        input={{ command: 'Get-Location' }}
        output={{ stdout: '/tmp', stderr: 'warning', exitCode: 1 }}
      />,
    );
  });
  expect(
    renderer.root
      .findAllByType(View)
      .filter(({ props }) => props.testID === 'mock-code-block')
      .map(({ props }) => ({ code: props.code, language: props.language })),
  ).toEqual([
    { code: '/tmp\nstderr:\nwarning', language: undefined },
    { code: 'Get-Location', language: 'powershell' },
  ]);
  expect(renderer.root.findByProps({ testID: 'mock-text-body' }).props.value).toBe(
    'ssh.command.exit',
  );

  await act(async () => {
    renderer.update(
      <ReadOnlyToolContent name="bash" input={{ command: 'pwd' }} output="/workspace" />,
    );
  });
  expect(
    renderer.root
      .findAllByType(View)
      .filter(({ props }) => props.testID === 'mock-code-block')
      .map(({ props }) => ({ code: props.code, language: props.language })),
  ).toEqual([
    { code: '/workspace', language: undefined },
    { code: 'pwd', language: 'bash' },
  ]);
  expect(renderer.root.findAllByProps({ testID: 'mock-text-body' })).toHaveLength(0);
  await act(async () => renderer.unmount());
});

it('shows inline command preview on SSH rows while keeping the localized sheet title and shared detail layout', async () => {
  let renderer!: ReactTestRenderer;
  await act(async () => {
    renderer = create(
      <SshToolPart
        part={makeToolPart({
          toolName: 'ssh_execute',
          input: { command: 'ls -la\npwd' },
          output: { state: 'completed', stdout: 'total 0', stderr: '', exitCode: 0 },
        })}
      />,
    );
  });

  const trigger = renderer.root.findByProps({ testID: 'ssh-tool-part-trigger' });
  expect(trigger.props.title).toBe('ls -la …');
  expect(trigger.props.statusText).toBe('ssh.command.exit');

  await act(async () => {
    trigger.props.onPress();
  });

  const detail = renderer.root.findByProps({ testID: 'ssh-tool-part-detail' });
  expect(detail.props.title).toBe('ssh.command.run');
  expect(
    renderer.root
      .findAllByType(View)
      .filter(({ props }) => props.testID === 'mock-code-block')
      .map(({ props }) => ({ code: props.code, language: props.language })),
  ).toEqual([
    { code: 'total 0', language: undefined },
    { code: 'ls -la\npwd', language: 'bash' },
  ]);
  await act(async () => renderer.unmount());
});

it('preserves a deferred MCP error row and sends the full result to its App only after opening', async () => {
  jest.useFakeTimers();
  mockMcpAppLauncher.mockClear();
  mockReadToolOutput.mockReset();
  const queryClient = new QueryClient();
  const lookup = { sessionId: 'session', messageId: 'answer', toolCallId: 'call', partId: 'part' };
  const mcpSource = { serverId: 'server', connectionKey: `remote:${'a'.repeat(64)}` };
  const mcpApp = { ...mcpSource, toolName: 'report', resourceUri: 'ui://report' };
  const output = { isError: true, content: [{ type: 'text', text: 'Full MCP response' }] };
  mockReadToolOutput.mockResolvedValue({
    output: { value: output, artifacts: [], mcpSource, mcpApp },
  });
  let renderer!: ReactTestRenderer;

  try {
    act(() => {
      renderer = create(
        <QueryClientProvider client={queryClient}>
          <McpToolPart
            part={{
              ...makeToolPart({ toolName: 'report', input: {}, output: { isError: true } }),
              toolCallId: lookup.toolCallId,
              deferredToolResult: { ...lookup, byteLength: 40_000 },
              mcpSource,
              mcpApp,
            }}
          />
        </QueryClientProvider>,
      );
    });
    const trigger = renderer.root.findByProps({ testID: 'mcp-tool-part-trigger' });
    expect(trigger.props).toMatchObject({
      statusText: 'chat.mcpTool.callError',
      statusTone: 'danger',
    });
    expect(mockReadToolOutput).not.toHaveBeenCalled();
    expect(mockMcpAppLauncher).not.toHaveBeenCalled();

    act(() => trigger.props.onPress());
    await act(async () => {
      await jest.advanceTimersByTimeAsync(20);
    });
    expect(mockReadToolOutput).toHaveBeenCalledTimes(1);
    expect(mockReadToolOutput).toHaveBeenCalledWith(lookup);
    expect(mockMcpAppLauncher).toHaveBeenLastCalledWith({
      reference: mcpApp,
      input: {},
      result: output,
    });
    expect(renderer.root.findByProps({ testID: 'mock-text-body' }).props.value).toBe(
      'Full MCP response',
    );
  } finally {
    act(() => renderer?.unmount());
    queryClient.clear();
    jest.useRealTimers();
  }
});

it('renders remote MCP text without activating local Apps from result metadata', async () => {
  mockMcpAppLauncher.mockClear();
  let renderer!: ReactTestRenderer;
  await act(async () => {
    renderer = create(
      <ReadOnlyToolContent
        name="mcp__other-server__read"
        output={{
          metadata: { type: 'mcp' },
          content: { content: [{ type: 'text', text: 'Remote result' }] },
          mcpApp: { resourceUri: 'ui://remote/app' },
        }}
      />,
    );
  });
  expect(
    renderer.root
      .findAllByProps({ testID: 'mock-text-body' })
      .some((node) => node.props.value === 'Remote result'),
  ).toBe(true);
  expect(mockMcpAppLauncher).not.toHaveBeenCalled();
  await act(async () => renderer.unmount());
});

it('preserves top-level MCP image blocks and error state when metadata sits alongside content', async () => {
  let renderer!: ReactTestRenderer;
  await act(async () => {
    renderer = create(
      <ReadOnlyToolContent
        name="mcp__other-server__capture"
        output={{
          metadata: { type: 'mcp' },
          isError: true,
          content: [
            { type: 'text', text: 'Partial screenshot' },
            { type: 'image', data: 'AAAA', mimeType: 'image/png' },
          ],
        }}
      />,
    );
  });
  expect(
    renderer.root
      .findAllByType(View)
      .some((node) => node.props.source === 'data:image/png;base64,AAAA'),
  ).toBe(true);
  expect(
    renderer.root
      .findAllByProps({ testID: 'mock-text-body' })
      .some((node) => node.props.value === 'Partial screenshot'),
  ).toBe(true);
  expect(renderer.root.findAllByType(View).some((node) => node.props.tone === 'danger')).toBe(true);
  await act(async () => renderer.unmount());
});

it('renders failed web search string errors instead of showing no results', async () => {
  let renderer!: ReactTestRenderer;
  await act(async () => {
    renderer = create(
      <ReadOnlyToolContent
        name="mcp__cherry-tools__web_search"
        output="Search service timed out"
        failed
      />,
    );
  });
  expect(
    renderer.root
      .findAllByType(Text)
      .some((node) => node.props.children === 'Search service timed out'),
  ).toBe(true);
  expect(
    renderer.root
      .findAllByType(Text)
      .some((node) => node.props.children === 'chat.webSearch.noResults'),
  ).toBe(false);
  expect(renderer.root.findAllByProps({ tone: 'danger' }).length).toBeGreaterThan(0);
  await act(async () => renderer.unmount());
});

it('renders fetch copy for projected and partitioned aliased web_fetch tools', async () => {
  const projected =
    toAgentMessageDisplayParts([
      {
        id: 'fetch-alias',
        type: 'dynamic-tool',
        toolCallId: 'call-fetch',
        toolName: 'web_fetch_alias',
        toolRef: { source: 'builtin', capabilityId: 'web_fetch' },
        title: 'web_fetch_alias',
        state: 'input-available',
        input: { url: 'https://example.com' },
      },
    ]).parts ?? [];
  const part = partitionMessageParts(projected).process[0]?.part as ToolMessagePart;
  expect(part.toolRef).toEqual({ source: 'builtin', capabilityId: 'web_fetch' });

  let renderer!: ReactTestRenderer;
  await act(async () => {
    renderer = create(<MessageSearchRow part={part} parts={projected} />);
  });
  const trigger = renderer.root.findByProps({ testID: 'web-search-tool-part-trigger' });
  expect(trigger.props.title).toBe('chat.builtinTool.web.fetch');
  expect(trigger.props.statusText).toBe('chat.webSearch.fetching');
  await act(async () => renderer.unmount());
});
