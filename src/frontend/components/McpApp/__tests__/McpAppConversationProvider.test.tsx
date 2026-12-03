import { Button, Dialog } from '@cherrystudio/ui/components';
import { type ReactNode, useLayoutEffect } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import {
  McpAppContextNotice,
  McpAppConversationProvider,
  useMcpAppConversation,
} from '../McpAppConversationProvider';

const mockInsert = jest.fn();
const mockInputRef = { current: { insertText: mockInsert } };
const mockAddAttachments = jest.fn();
const mockMeta = { inputRef: mockInputRef, sessionKey: 1 };
jest.mock('@cherrystudio/ui/components', () => ({
  Button: () => null,
  Dialog: ({ children }: { children: ReactNode }) => children,
}));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('@/frontend/components/Composer', () => ({
  useComposerMeta: () => mockMeta,
  useComposerActions: () => ({ addAttachments: mockAddAttachments }),
}));

test('keeps pending context through a same-key handoff and isolates late actions after a switch', () => {
  type Actions = NonNullable<ReturnType<typeof useMcpAppConversation>>;
  let actions!: Actions;
  function Probe() {
    const current = useMcpAppConversation()!;
    useLayoutEffect(() => {
      actions = current;
    }, [current]);
    return null;
  }
  const tree = (sessionKey: number, agentId: string) => (
    <McpAppConversationProvider enabled sessionKey={sessionKey} agentId={agentId}>
      <Probe />
      <McpAppContextNotice />
    </McpAppConversationProvider>
  );
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(tree(1, 'draft-agent'));
  });
  const origin = actions;
  act(() => origin.updateContext('shared', 'First', 'Draft context'));
  const captured = origin.snapshot();
  const button = (label: string) =>
    renderer.root.findAllByType(Button).find(({ props }) => props.children === label)!;
  const dialog = () => renderer.root.findByType(Dialog);
  act(() => button('mcp.apps.context').props.onPress());
  expect(dialog().props.open).toBe(true);
  act(() => button('common.ok').props.onPress());
  expect(dialog().props.open).toBe(false);
  act(() => button('mcp.apps.context').props.onPress());
  act(() => renderer.update(tree(1, 'resolved-agent')));
  expect(actions.snapshot()).toBe(captured);
  expect(dialog().props.open).toBe(true);

  mockMeta.sessionKey = 2;
  act(() => renderer.update(tree(2, 'another-agent')));
  expect(actions.snapshot()).toEqual([]);
  act(() => actions.updateContext('shared', 'Second', 'New context'));
  expect(dialog().props.open).toBe(false);
  act(() => origin.consumed(captured));
  expect(origin.snapshot()).toEqual([]);
  expect(actions.snapshot()).toEqual([{ key: 'shared', title: 'Second', text: 'New context' }]);
  expect(() => origin.message('Stale message')).toThrow('The conversation input is unavailable.');
  expect(mockInsert).not.toHaveBeenCalled();
  act(() => actions.message('Current message'));
  expect(mockInsert).toHaveBeenCalledWith('\nCurrent message\n');
  act(() => renderer.unmount());
});
