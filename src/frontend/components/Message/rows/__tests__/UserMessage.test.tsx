import type { ReactElement } from 'react';
import { ScrollView, View } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type { CherryMessagePart } from '@/shared/data/types/message';

import type { MessageListItem } from '../../types';
import { UserMessage } from '../UserMessage';

jest.mock('../../../../../../packages/ui/src/components/background-press', () => ({
  get BackgroundPressExclusion() {
    return jest.requireMock('@cherrystudio/ui/components').BackgroundPressExclusion;
  },
}));

jest.mock('@cherrystudio/ui/components', () => ({
  MessageBubble: jest.requireActual('@cherrystudio/ui/components').MessageBubble,

  Typography: jest.requireActual('@cherrystudio/ui/components').Typography,
  BackgroundPressExclusion: (props: object) =>
    jest.requireActual('react').createElement('BackgroundPressExclusion', props),
}));

jest.mock('@/frontend/components/FileEntryPreview', () => ({
  FileEntryPreview: (props: object) =>
    jest.requireActual('react').createElement('FileEntryPreview', props),
}));

jest.mock('@/frontend/hooks/file', () => ({
  useFileOcrState: () => undefined,
  useAudioTranscriptionActivity: () => undefined,
}));

jest.mock('../../parts/MessageParts', () => {
  const { createElement } = jest.requireActual('react');

  return {
    MessageParts: (props: object) => createElement('MessageParts', props),
  };
});

describe('UserMessage', () => {
  test('outlines the edited question without changing body or attachment content', () => {
    const message = createMessage([textPart('Hello')]);
    const renderer = render(<UserMessage message={message} editingContext="question" />);
    const outline = renderer.root.findByProps({ testID: 'editing-question-outline' });
    expect(outline.props.pointerEvents).toBe('none');
    expect(outline.props.className).toContain('border-[1.5px]');
    expect(renderer.root.findByType('MessageParts').props.message).toBe(message);
    act(() => renderer.update(<UserMessage message={message} />));
    expect(renderer.root.findAllByProps({ testID: 'editing-question-outline' })).toHaveLength(0);
    act(() => renderer.unmount());
  });

  test('quiets continuation bubble chrome without reducing text opacity', () => {
    const message = createMessage([textPart('Hello')]);
    const renderer = render(<UserMessage message={message} editingContext="continuation" />);
    const bubble = renderer.root.find(
      (node) => node.type === View && node.props.className?.includes('bg-transparent'),
    );
    expect(bubble.props.className).toContain('bg-transparent');
    expect(bubble.props.className).not.toContain('opacity');
    expect(renderer.root.findByType('MessageParts').props.message).toBe(message);
    act(() => renderer.unmount());
  });

  test('keeps a text-only message in the bubble', () => {
    const message = createMessage([textPart('Hello')]);
    const renderer = render(<UserMessage message={message} />);

    expect(renderer.root.findAllByType(ScrollView)).toHaveLength(0);
    expect(renderer.root.findByType('MessageParts').props).toEqual(
      expect.objectContaining({ message, renderMode: 'plainText' }),
    );
  });

  test('groups managed attachments and their gaps inside one exclusion above the text bubble', () => {
    const first = managedFilePart('first.png', '00000000-0000-7000-8000-000000000001');
    const second = managedFilePart('second.pdf', '00000000-0000-7000-8000-000000000002');
    const message = createMessage([textPart('Hello'), first, second]);
    const renderer = render(<UserMessage message={message} />);
    const group = renderer.root.findByType('BackgroundPressExclusion');
    const renderedContent = renderer.root.findAll(
      (node) => node.type === 'FileEntryPreview' || node.type === 'MessageParts',
    );

    expect(renderer.root.findAllByType(ScrollView)).toHaveLength(0);
    expect(group.props.className.split(' ')).toEqual(
      expect.arrayContaining(['w-full', 'self-end', 'flex-wrap', 'justify-end', 'gap-2']),
    );
    expect(group.findAllByType('FileEntryPreview').map((node) => node.props.entryId)).toEqual([
      '00000000-0000-7000-8000-000000000001',
      '00000000-0000-7000-8000-000000000002',
    ]);
    expect(renderedContent.map((node) => node.type)).toEqual([
      'FileEntryPreview',
      'FileEntryPreview',
      'MessageParts',
    ]);
    expect(renderer.root.findByType('MessageParts').props.message.data.parts).toEqual([
      message.data.parts?.[0],
    ]);
  });

  test('places source-owned attachments in the same right-aligned wrapping group', () => {
    const renderer = render(
      <UserMessage
        message={createMessage([textPart('Hello')])}
        attachments={<View testID="remote-card" />}
      />,
    );
    const card = renderer.root.findByProps({ testID: 'remote-card' });
    const group = card.parent;
    expect(group?.props.className).toEqual(expect.stringContaining('justify-end'));
    expect(group?.props.className).toEqual(expect.stringContaining('flex-wrap'));
    expect(renderer.root.findAllByType('MessageParts')).toHaveLength(1);
    act(() => renderer.unmount());
  });

  test('keeps attachment-only messages without an empty bubble', () => {
    const message = createMessage([
      managedFilePart('photo.png', '00000000-0000-7000-8000-000000000003'),
    ]);
    const renderer = render(<UserMessage message={message} />);

    expect(renderer.root.findAllByType('FileEntryPreview')).toHaveLength(1);
    expect(renderer.root.findAllByType('MessageParts')).toHaveLength(0);
    expect(
      renderer.root.findAll(
        (node) =>
          node.type === View &&
          typeof node.props.className === 'string' &&
          node.props.className.includes('bg-chat-user'),
      ),
    ).toHaveLength(0);
  });
});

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

function createMessage(parts: CherryMessagePart[]): MessageListItem {
  return {
    data: { parts },
    id: '00000000-0000-7000-8000-000000000010',
    role: 'user',
    status: 'success',
  };
}

function textPart(text: string): CherryMessagePart {
  return { text, type: 'text' };
}

function managedFilePart(filename: string, fileEntryId: string): CherryMessagePart {
  return {
    filename,
    mediaType: filename.endsWith('.png') ? 'image/png' : 'application/pdf',
    providerMetadata: { cherry: { fileEntryId } },
    type: 'file',
    url: `file:///${filename}`,
  };
}
