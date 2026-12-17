import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { MarkdownText, MarkdownTextConfigProvider } from '../MarkdownText';

const mockCherryMarkdownText = jest.fn((_props: Record<string, unknown>) => null);
const mockOpenExternalUrl = jest.fn();
let mockStoredFontSizeStep = 1;
const mockUsePreference = jest.fn((_key: string) => [mockStoredFontSizeStep, jest.fn()]);
const mockTranslate = (key: string) => `translated:${key}`;
const mockUseTranslation = jest.fn(() => ({ t: mockTranslate }));

jest.mock('@cherrystudio/ui/components', () => ({
  WebSurface: jest.requireActual('@cherrystudio/ui/components').WebSurface,

  Glyph: jest.requireActual('@cherrystudio/ui/components').Glyph,

  MarkdownText: (props: Record<string, unknown>) => mockCherryMarkdownText(props),
}));
jest.mock('@/frontend/data/hooks', () => ({
  usePreference: (key: string) => mockUsePreference(key),
}));
jest.mock('react-i18next', () => ({ useTranslation: () => mockUseTranslation() }));
jest.mock('@/frontend/utils/openExternalUrl', () => ({
  openExternalUrl: (url: string) => mockOpenExternalUrl(url),
}));
jest.mock('@/frontend/components/FullscreenContent', () => ({
  TableFullscreenModal: (props: Record<string, unknown>) =>
    jest.requireActual('react').createElement('TableFullscreenModal', props),
}));

describe('MarkdownText adapter', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockStoredFontSizeStep = 1;
  });

  it('passes the stored preference and external-link action to CherryUI', () => {
    act(() => {
      create(<MarkdownText markdown="[Cherry](https://cherry-ai.com)" />);
    });

    expect(mockCherryMarkdownText).toHaveBeenCalledWith(
      expect.objectContaining({
        accessibilityLabels: {
          codeBlock: {
            unwrap: 'translated:common.disableLineWrap',
            wrap: 'translated:common.wrapLines',
          },
          table: {
            expand: 'translated:chat.fullscreen.expandTable',
          },
        },
        blockRenderers: { mermaid: expect.any(Function) },
        citationLinkPrefix: 'cite:',
        fontSizeStep: 1,
        isStreaming: false,
        markdown: '[Cherry](https://cherry-ai.com)',
        onExpandTable: expect.any(Function),
        selectable: false,
        selectionMenuLabels: {
          copy: 'translated:common.copy',
          copyAsMarkdown: 'translated:common.copyAsMarkdown',
          copyCell: 'translated:common.copyCell',
          copyRow: 'translated:common.copyRow',
        },
      }),
    );
    expect(mockUsePreference).toHaveBeenCalledWith('ui.font_size_step');
    expect(mockUseTranslation).toHaveBeenCalledTimes(1);
    const onLinkPress = mockCherryMarkdownText.mock.calls[0]?.[0].onLinkPress as
      | ((url: string) => void)
      | undefined;
    act(() => onLinkPress?.('https://cherry-ai.com'));
    expect(mockOpenExternalUrl).toHaveBeenCalledWith('https://cherry-ai.com');
  });

  it('uses an explicit preview step without changing renderer mode', () => {
    act(() => {
      create(<MarkdownText fontSizeStep={2} isStreaming markdown="Preview" selectable={false} />);
    });

    expect(mockCherryMarkdownText).toHaveBeenCalledWith(
      expect.objectContaining({ fontSizeStep: 2, isStreaming: true, selectable: false }),
    );
  });

  it('subscribes once for all provided Markdown and preserves per-item selection and preview settings', () => {
    const items = (
      <>
        <MarkdownText markdown="Answer" selectable={false} />
        <MarkdownText fontSizeStep={2} markdown="Preview" selectable />
      </>
    );
    let renderer!: ReactTestRenderer;
    act(() => {
      renderer = create(<MarkdownTextConfigProvider>{items}</MarkdownTextConfigProvider>);
    });
    expect(mockUsePreference).toHaveBeenCalledTimes(1);
    expect(mockUsePreference).toHaveBeenCalledWith('ui.font_size_step');
    expect(mockUseTranslation).toHaveBeenCalledTimes(1);
    expect(mockCherryMarkdownText).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ fontSizeStep: 1, markdown: 'Answer', selectable: false }),
    );
    expect(mockCherryMarkdownText).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ fontSizeStep: 2, markdown: 'Preview', selectable: true }),
    );
    expect(mockCherryMarkdownText.mock.calls[0][0].selectionMenuLabels).toBe(
      mockCherryMarkdownText.mock.calls[1][0].selectionMenuLabels,
    );

    mockStoredFontSizeStep = 2;
    act(() => renderer.update(<MarkdownTextConfigProvider>{items}</MarkdownTextConfigProvider>));
    expect(mockUsePreference).toHaveBeenCalledTimes(2);
    expect(mockUseTranslation).toHaveBeenCalledTimes(2);
    expect(mockCherryMarkdownText).toHaveBeenCalledWith(
      expect.objectContaining({ fontSizeStep: 2, markdown: 'Answer' }),
    );
    act(() => renderer.unmount());
  });

  it.each([
    ['cite:https%3A%2F%2Fgoldprice.org%2Fgold-price.html', 'https://goldprice.org/gold-price.html'],
    ['cite:https%3A%2F%2Fexample.com%2Fa%29b', 'https://example.com/a)b'],
    ['cite:https%3A%2F%2Fexample.com%2Fa%28b', 'https://example.com/a(b'],
    ['cite:https%3A%2F%2Fexample.com%2Fa%2528b%2529', 'https://example.com/a%28b%29'],
  ])('opens a prefixed citation link as its original external URL: %s', (link, url) => {
    act(() => {
      create(<MarkdownText markdown="Citation" />);
    });

    const onLinkPress = mockCherryMarkdownText.mock.calls[0]?.[0].onLinkPress as
      | ((url: string) => void)
      | undefined;
    act(() => onLinkPress?.(link));

    expect(mockOpenExternalUrl).toHaveBeenCalledWith(url);
  });
});

it('keeps Mermaid and scopes extra renderers to one Markdown host', () => {
  const render = jest.fn();
  act(() => {
    create(<MarkdownText markdown="answer" blocks={{ 'openui-lang': render }} />);
  });
  expect(mockCherryMarkdownText).toHaveBeenLastCalledWith(
    expect.objectContaining({
      blockRenderers: { mermaid: expect.any(Function), 'openui-lang': render },
    }),
  );
});

it('opens and closes TableFullscreenModal on demand when a table expand trigger fires', () => {
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(<MarkdownText markdown="| A | B |\n| - | - |\n| 1 | 2 |" />);
  });
  expect(renderer.root.findAllByType('TableFullscreenModal' as never)).toHaveLength(0);

  const onExpandTable = mockCherryMarkdownText.mock.lastCall?.[0].onExpandTable as (event: {
    markdown: string;
    tableKey: string;
  }) => void;
  act(() => onExpandTable({ markdown: '| A | B |\n| - | - |\n| 1 | 2 |', tableKey: 'table:0' }));
  const modal = renderer.root.findByType('TableFullscreenModal' as never);
  expect(modal.props).toMatchObject({
    markdown: '| A | B |\n| - | - |\n| 1 | 2 |',
    open: true,
  });

  act(() => modal.props.onClose());
  expect(renderer.root.findAllByType('TableFullscreenModal' as never)).toHaveLength(0);
  act(() => renderer.unmount());
});
