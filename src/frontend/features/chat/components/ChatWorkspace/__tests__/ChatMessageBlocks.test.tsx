import { use } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { MessageBlockContext } from '@/frontend/components/Message';

import { ChatMessageBlocks } from '../context/ChatMessageBlocks';

jest.mock('@/frontend/components/Message', () =>
  jest.requireActual('@/frontend/components/Message/parts/MessageBlockContext'),
);

function Answer() {
  const blocks = use(MessageBlockContext)?.('m', 'answer:0');
  return <>{Object.keys(blocks ?? {}).join(',')}</>;
}
test('a local session enables the OpenUI renderer and leaving it removes the capability', () => {
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(
      <ChatMessageBlocks sessionId="s">
        <Answer />
      </ChatMessageBlocks>,
    );
  });
  expect(renderer.toJSON()).toBe('openui-lang');
  act(() =>
    renderer.update(
      <ChatMessageBlocks>
        <Answer />
      </ChatMessageBlocks>,
    ),
  );
  expect(renderer.toJSON()).toBeNull();
  act(() => renderer.unmount());
});
