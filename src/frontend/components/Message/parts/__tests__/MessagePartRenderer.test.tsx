import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type { CherryMessagePart } from '@/shared/data/types/message';

import { MessagePartRenderer } from '../MessagePartRenderer';
import { ReasoningPart } from '../ReasoningPart';
import { TextPart } from '../TextPart';

jest.mock('../CodePart', () => ({ CodePart: () => null }));
jest.mock('../CompactPart', () => ({ CompactPart: () => null }));
jest.mock('../CompactionAnchorPart', () => ({ CompactionAnchorPart: () => null }));
jest.mock('../ErrorPart', () => ({ ErrorPart: () => null }));
jest.mock('../FilePart', () => ({ FilePart: () => null }));
jest.mock('../ReasoningPart', () => ({ ReasoningPart: () => null }));
jest.mock('../SourceUrlPart', () => ({ SourceUrlPart: () => null }));
jest.mock('../TextPart', () => ({ TextPart: jest.fn(() => null) }));
jest.mock('../tools/ToolPartRenderer', () => ({ ToolPartRenderer: () => null }));
jest.mock('../TranslationPart', () => ({ TranslationPart: () => null }));
jest.mock('../UnknownPart', () => ({ UnknownPart: () => null }));

const mockTextPart = jest.mocked(TextPart);

describe('MessagePartRenderer', () => {
  beforeEach(() => {
    mockTextPart.mockClear();
  });

  test.each([
    {
      filename: 'reference.pdf',
      mediaType: 'application/pdf',
      sourceId: 'source-1',
      title: 'Reference',
      type: 'source-document',
    },
    {
      data: { duration: 10, url: 'https://example.com/video.mp4' },
      type: 'data-video',
    },
  ] as CherryMessagePart[])('does not render unsupported $type parts', (part) => {
    let renderer: ReactTestRenderer | undefined;

    act(() => {
      renderer = create(<MessagePartRenderer isStreaming={false} part={part} />);
    });

    expect(renderer?.toJSON()).toBeNull();
  });

  test('does not rerender an unchanged part when only surrounding message parts change', () => {
    const part = { state: 'done', text: 'Stable answer', type: 'text' } as const;
    const firstResolvedText = { markdown: 'Stable answer', plainText: 'Stable answer' };
    let renderer: ReactTestRenderer | undefined;
    act(() => {
      renderer = create(
        <MessagePartRenderer
          isStreaming={false}
          messageParts={[part]}
          part={part}
          resolvedText={firstResolvedText}
        />,
      );
    });
    mockTextPart.mockClear();

    act(() => {
      renderer?.update(
        <MessagePartRenderer
          isStreaming={false}
          messageParts={[part, { state: 'streaming', text: 'New text', type: 'text' }]}
          part={part}
          resolvedText={{ ...firstResolvedText }}
        />,
      );
    });

    expect(mockTextPart).not.toHaveBeenCalled();
  });

  test('compares Markdown without touching a lazy plain-text projection', () => {
    const part = { type: 'text', state: 'done', text: 'Answer' } as const;
    const plainText = jest.fn(() => 'Answer');
    const draw = (isStreaming: boolean) => (
      <MessagePartRenderer
        isStreaming={isStreaming}
        part={part}
        resolvedText={{
          markdown: 'Answer',
          get plainText() {
            return plainText();
          },
        }}
      />
    );
    let renderer!: ReactTestRenderer;
    act(() => {
      renderer = create(draw(true));
    });
    act(() => renderer.update(draw(false)));
    expect(mockTextPart).toHaveBeenCalledTimes(1);
    expect(plainText).not.toHaveBeenCalled();
    act(() => renderer.unmount());
  });

  test('compares only plain text in plain-text mode and updates when it changes', () => {
    const part = { type: 'text', state: 'done', text: 'Answer' } as const;
    const markdown = jest.fn(() => 'Answer');
    const draw = (plainText: string) => (
      <MessagePartRenderer
        isStreaming={false}
        part={part}
        renderMode="plainText"
        resolvedText={{
          plainText,
          get markdown() {
            return markdown();
          },
        }}
      />
    );
    let renderer!: ReactTestRenderer;
    act(() => {
      renderer = create(draw('Answer'));
    });
    act(() => renderer.update(draw('Updated answer')));
    expect(mockTextPart).toHaveBeenCalledTimes(2);
    expect(markdown).not.toHaveBeenCalled();
    act(() => renderer.unmount());
  });

  test.each(['text', 'reasoning', 'data-code', 'data-compact', 'data-translation'] as const)(
    'settles a %s part even when a stopped message retains the same part object',
    (type) => {
      const part = {
        type,
        state: 'streaming',
        text: 'Partial',
        data: { content: 'Partial' },
      } as CherryMessagePart;
      const draw = (isStreaming: boolean) => (
        <MessagePartRenderer isStreaming={isStreaming} part={part} />
      );
      let renderer!: ReactTestRenderer;
      act(() => {
        renderer = create(draw(true));
      });
      const child = renderer.root
        .findAll((node) => node.props.part === part && node.props.isStreaming === true)
        .at(-1)!;
      act(() => renderer.update(draw(false)));
      expect(child.props.isStreaming).toBe(false);
      act(() => renderer.unmount());
    },
  );

  test.each(['text', 'reasoning'] as const)(
    'settles a %s block while the next block is still streaming',
    (type) => {
      const part = { state: 'streaming', text: '我来帮', type } as const;
      const completePart = { ...part, state: 'done', text: '我来帮你查看日历。' } as const;
      const component = type === 'text' ? TextPart : ReasoningPart;
      let renderer: ReactTestRenderer | undefined;

      act(() => {
        renderer = create(<MessagePartRenderer isStreaming part={part} />);
      });
      const block = renderer!.root.findByType(component);
      expect(block.props.isStreaming).toBe(true);

      act(() => {
        renderer!.update(
          <MessagePartRenderer
            isStreaming
            messageParts={[
              completePart,
              { state: 'streaming', text: '正在查询', type: 'reasoning' },
            ]}
            part={completePart}
          />,
        );
      });

      expect(renderer!.root.findByType(component)).toBe(block);
      expect(block.props.isStreaming).toBe(false);
      expect(block.props.part.text).toBe('我来帮你查看日历。');

      act(() => renderer!.unmount());
    },
  );
});
