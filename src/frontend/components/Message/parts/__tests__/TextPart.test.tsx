import { Image } from '@cherrystudio/ui/components';
import { Text } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { splitToolMentions } from '@/frontend/utils/toolMentions';
import type { CherryMessagePart } from '@/shared/data/types/message';

import { MessageTextSelectableContext } from '../MessageSelectionActionContext';
import { TextPart } from '../TextPart';
import { splitTextReferences } from '../textReferences';

type TextMessagePart = Extract<CherryMessagePart, { type: 'text' }>;

jest.mock('@test/cherry-ui/image', () => jest.requireActual('@test/cherry-ui').forward('Image'));

jest.mock('@cherrystudio/ui/components', () => ({
  InlineMention: jest.requireActual('@cherrystudio/ui/components').InlineMention,

  Typography: jest.requireActual('@cherrystudio/ui/components').Typography,
  AnchoredInfoPopover: (props: object) =>
    jest.requireActual('react').createElement('AnchoredInfoPopover', props),
  Image: 'Image',
}));

jest.mock('uniwind', () => ({
  useUniwind: () => ({ theme: 'light' }),
  useCSSVariable: () => ['#000000'],
  useResolveClassNames: () => ({ fontSize: 16 }),
}));
jest.mock('@/frontend/utils/toolMentions', () => ({
  splitToolMentions: jest.fn(jest.requireActual('@/frontend/utils/toolMentions').splitToolMentions),
}));
jest.mock('../textReferences', () => ({
  splitTextReferences: jest.fn(jest.requireActual('../textReferences').splitTextReferences),
}));

jest.mock('../PartMarkdown', () => ({
  PartMarkdown: (props: object) => jest.requireActual('react').createElement('PartMarkdown', props),
}));

const part: TextMessagePart = { state: 'done', text: 'Answer', type: 'text' };

describe('TextPart', () => {
  let renderer: ReactTestRenderer | undefined;

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
    jest.clearAllMocks();
  });

  test('keeps the Markdown renderer mounted while the answer settles', () => {
    act(() => {
      renderer = create(<TextPart isStreaming part={part} messageId="reply" />);
    });

    const markdown = renderer!.root.findByType('PartMarkdown');
    expect(markdown.props).toMatchObject({
      isStreaming: true,
      markdown: part.text,
      messageId: 'reply',
    });

    act(() => renderer!.update(<TextPart isStreaming={false} part={part} messageId="reply" />));
    expect(renderer!.root.findByType('PartMarkdown')).toBe(markdown);
    expect(markdown.props.isStreaming).toBe(false);
  });

  test('follows the transcript selection policy for ordinary text', () => {
    act(() => {
      renderer = create(
        <MessageTextSelectableContext value={false}>
          <TextPart isStreaming={false} part={part} renderMode="plainText" />
        </MessageTextSelectableContext>,
      );
    });

    expect(renderer!.root.findByType(Text).props).toMatchObject({
      accessibilityLabel: part.text,
      children: part.text,
      selectable: false,
    });
    expect(splitTextReferences).not.toHaveBeenCalled();
    expect(splitToolMentions).not.toHaveBeenCalled();
    expect(renderer!.root.findAllByType('AnchoredInfoPopover')).toHaveLength(0);

    act(() => {
      renderer!.update(<TextPart isStreaming={false} part={part} renderMode="plainText" />);
    });
    expect(renderer!.root.findByType(Text).props.selectable).toBe(true);
  });

  test('decorates a recorded inline reference without a quote', () => {
    const label = '@Development';
    act(() => {
      renderer = create(
        <TextPart
          isStreaming={false}
          renderMode="plainText"
          part={{
            ...part,
            text: `Check ${label}`,
            providerMetadata: {
              cherry: { references: [{ type: 'ssh', label, offset: 6 }] },
            },
          }}
        />,
      );
    });

    expect(
      renderer!.root.findAllByType(Text).find((node) => node.props.className === 'text-link')?.props
        .children,
    ).toBe(label);
  });

  test('keeps the message label intact and its inline skill icon decorative', () => {
    const reference = { type: 'skill-action', action: 'create', label: 'Create skill', offset: 0 };
    const text = `${reference.label} for this project`;
    act(() => {
      renderer = create(
        <TextPart
          isStreaming={false}
          renderMode="plainText"
          selectable={false}
          part={{ ...part, text, providerMetadata: { cherry: { references: [reference] } } }}
        />,
      );
    });

    expect(renderer!.root.findByProps({ accessibilityLabel: text }).props.selectable).toBe(false);
    expect(renderer!.root.findByType(Image).props).toMatchObject({
      accessible: false,
      accessibilityIgnoresInvertColors: true,
      contentFit: 'cover',
      tintColor: '#000000',
    });
  });

  test('routes old tool link syntax through the legacy parser', () => {
    const text = '[](tool://summarize)';
    act(() => {
      renderer = create(
        <TextPart isStreaming={false} part={{ ...part, text }} renderMode="plainText" />,
      );
    });

    expect(splitToolMentions).toHaveBeenCalledWith(text);
    expect(renderer!.root.findByType(Text).props.accessibilityLabel).toBe(text);
  });

  test('opens the complete quote at the native press position without measuring virtual text', () => {
    const quote = {
      id: 'quote',
      sourceMessageId: '00000000-0000-7000-8000-000000000001',
      text: 'The complete quoted passage, including the part hidden by the excerpt.',
      reference: { label: '“The complete…”', offset: 5 },
    };
    act(() => {
      renderer = create(
        <TextPart
          isStreaming={false}
          renderMode="plainText"
          part={{
            state: 'done',
            type: 'text',
            text: `Why? ${quote.reference.label}`,
            providerMetadata: {
              cherry: { quotes: [quote], quoteAuthor: { role: 'assistant', name: 'Cherry' } },
            },
          }}
        />,
      );
    });
    const trigger = renderer!.root
      .findAllByType(Text)
      .find((node) => node.props.accessibilityRole === 'button')!;
    act(() => {
      trigger.props.onPress({
        nativeEvent: { pageX: 217, pageY: 408, locationX: 3, locationY: 9 },
      });
    });
    const popover = () => renderer!.root.findByType('AnchoredInfoPopover');
    expect(popover().props).toMatchObject({
      anchor: { pageX: 217, pageY: 408, width: 0, height: 0 },
      text: quote.text,
      caption: 'Cherry',
    });
    act(() => popover().props.onClose());
    expect(popover().props.anchor).toBeUndefined();
  });
});
