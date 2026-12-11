import type { ComponentProps } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type { ConversationMessage } from '@/frontend/appShell/conversation';

import {
  ChatMessageRowProvider,
  type ChatMessageRowState,
  useChatMessageRow,
} from '../ChatMessageRowContext';

const seen = new Map<string, ChatMessageRowState[]>();

function RowProbe({ id }: { id: string }) {
  const row = useChatMessageRow(id);
  seen.set(id, [...(seen.get(id) ?? []), row]);
  return null;
}

function message(key: string, patch: Partial<ConversationMessage> = {}): ConversationMessage {
  return {
    key,
    state: 'success',
    completeness: 'complete',
    actions: {},
    display: { id: key, role: 'assistant', status: 'success', data: {} },
    ...patch,
  };
}

const tool = (key: string, state: 'streaming' | 'completed') =>
  ({ key, title: 'read', state }) as NonNullable<ConversationMessage['tools']>[number];

describe('ChatMessageRowContext', () => {
  let renderer: ReactTestRenderer | undefined;
  // One element instance across updates: the probes re-render only through
  // their own subscription, as mounted list rows do.
  const probes = (
    <>
      <RowProbe id="a" />
      <RowProbe id="b" />
      <RowProbe id="pending" />
    </>
  );
  const render = (
    messages: readonly ConversationMessage[],
    timestamps: ReadonlySet<string>,
    breakAfterMessageId?: string,
    editingMessageId?: string,
    disclaimerMessageId?: string,
    subscriptionPrompt?: ComponentProps<typeof ChatMessageRowProvider>['subscriptionPrompt'],
    failureModelSwitch?: ComponentProps<typeof ChatMessageRowProvider>['failureModelSwitch'],
    failureRecovery?: ComponentProps<typeof ChatMessageRowProvider>['failureRecovery'],
  ) => {
    const element = (
      <ChatMessageRowProvider
        messages={messages}
        timestampMessageIds={timestamps}
        breakAfterMessageId={breakAfterMessageId}
        editingMessageId={editingMessageId}
        disclaimerMessageId={disclaimerMessageId}
        subscriptionPrompt={subscriptionPrompt}
        failureModelSwitch={failureModelSwitch}
        failureRecovery={failureRecovery}
      >
        {probes}
      </ChatMessageRowProvider>
    );
    act(() => {
      if (renderer) renderer.update(element);
      else renderer = create(element);
    });
  };
  const latest = (id: string) => seen.get(id)?.at(-1);

  beforeEach(() => seen.clear());
  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
  });

  test('editing context follows the selected visible continuation and clears on exit', () => {
    const rows = [message('a'), message('b'), message('pending')];
    render(rows, new Set(), undefined, 'b');
    expect(latest('a')?.editingContext).toBeUndefined();
    expect(latest('b')?.editingContext).toBe('question');
    expect(latest('b')?.startsEditingContinuation).toBe(false);
    expect(latest('pending')?.editingContext).toBe('continuation');
    expect(latest('pending')?.startsEditingContinuation).toBe(true);
    render(rows, new Set());
    expect(latest('b')?.editingContext).toBeUndefined();
    expect(latest('pending')?.editingContext).toBeUndefined();
    expect(latest('pending')?.startsEditingContinuation).toBe(false);
  });

  test('a target outside the loaded branch does not quiet unrelated rows', () => {
    render([message('a'), message('b')], new Set(), undefined, 'not-loaded');
    expect(latest('a')?.editingContext).toBeUndefined();
    expect(latest('b')?.editingContext).toBeUndefined();
  });

  test('wakes only the row whose own state changed', () => {
    const a = message('a', { tools: [tool('call-1', 'streaming')] });
    render([a, message('b')], new Set(['a']));
    expect(seen.get('a')).toHaveLength(1);
    expect(seen.get('b')).toHaveLength(1);

    // A new transcript array with `a` untouched and `b` re-projected, as a
    // streamed update or a busy flip produces.
    render([a, message('b', { attachments: [{ key: 'f', name: 'f.pdf' }] })], new Set(['a']));
    expect(seen.get('a')).toHaveLength(1);
    expect(seen.get('b')).toHaveLength(2);
    expect(latest('b')?.attachments).toEqual([{ key: 'f', name: 'f.pdf' }]);
  });

  test('notifies only the affected rows as failure recovery moves', () => {
    const rows = [message('a'), message('b'), message('pending')];
    const timestamps = new Set<string>();
    const actions = { onNewChat: jest.fn() };
    const withRecovery = (messageId: string) =>
      render(rows, timestamps, undefined, undefined, undefined, undefined, undefined, {
        messageId,
        actions,
      });

    withRecovery('b');
    expect(latest('b')?.failureRecovery).toBe(actions);
    withRecovery('b');
    expect(seen.get('b')).toHaveLength(1);

    withRecovery('pending');
    expect(latest('b')?.failureRecovery).toBeUndefined();
    expect(latest('pending')?.failureRecovery).toBe(actions);
    expect(seen.get('a')).toHaveLength(1);
    expect(seen.get('b')).toHaveLength(2);
    expect(seen.get('pending')).toHaveLength(2);
  });

  test('only wakes the targeted row when the subscription prompt appears or clears', () => {
    const rows = [message('a'), message('b')];
    const open = jest.fn();
    render(rows, new Set());
    render(rows, new Set(), undefined, undefined, undefined, {
      messageId: 'b',
      planName: 'Plus',
      open,
    });
    expect(latest('b')?.subscriptionPrompt).toMatchObject({ planName: 'Plus', open });
    render(rows, new Set());
    expect(latest('b')?.subscriptionPrompt).toBeUndefined();
    expect(seen.get('a')).toHaveLength(1);
    expect(seen.get('b')).toHaveLength(3);
  });

  test('delivers tool progress to a row whose list item did not change', () => {
    render([message('a', { state: 'streaming', tools: [tool('call-1', 'streaming')] })], new Set());

    render([message('a', { state: 'success', tools: [tool('call-1', 'completed')] })], new Set());

    expect(latest('a')).toMatchObject({
      messageState: 'success',
      tools: [expect.objectContaining({ state: 'completed' })],
    });
  });

  test('notifies only the affected row when deferred content becomes complete', () => {
    const display = message('a').display;
    render([message('a', { completeness: 'partial', display }), message('b')], new Set());
    render([message('a', { completeness: 'complete', display }), message('b')], new Set());
    expect(latest('a')?.completeness).toBe('complete');
    expect(seen.get('a')).toHaveLength(2);
    expect(seen.get('b')).toHaveLength(1);
  });

  test('shows a timestamp on a row before its source message arrives', () => {
    render([message('a')], new Set());
    expect(latest('pending')?.showsTimestamp).toBe(false);

    render([message('a')], new Set(['pending']));
    expect(latest('pending')?.showsTimestamp).toBe(true);
    expect(seen.get('a')).toHaveLength(1);
  });

  test('a fork-origin divider breaks selection adjacency on both sides', () => {
    const messages = [message('a'), message('b')];
    render(messages, new Set());
    expect(latest('a')?.nextMessageId).toBe('b');
    expect(latest('b')?.previousMessageId).toBe('a');

    render(messages, new Set(), 'a');
    expect(latest('a')?.nextMessageId).toBeUndefined();
    expect(latest('b')?.previousMessageId).toBeUndefined();
  });

  test('tracks disclaimerMessageId and wakes only rows whose flag changed', () => {
    const rows = [message('a'), message('b'), message('pending')];
    render(rows, new Set(), undefined, undefined, 'a');
    expect(latest('a')?.showsDisclaimer).toBe(true);
    expect(latest('b')?.showsDisclaimer).toBe(false);
    expect(seen.get('a')).toHaveLength(1);
    expect(seen.get('b')).toHaveLength(1);
    expect(seen.get('pending')).toHaveLength(1);

    render(rows, new Set(), undefined, undefined, 'pending');
    expect(latest('a')?.showsDisclaimer).toBe(false);
    expect(latest('b')?.showsDisclaimer).toBe(false);
    expect(latest('pending')?.showsDisclaimer).toBe(true);
    expect(seen.get('a')).toHaveLength(2);
    expect(seen.get('b')).toHaveLength(1);
    expect(seen.get('pending')).toHaveLength(2);
  });

  test('scopes failureModelSwitch to the matching row and wakes only changed rows', () => {
    const rows = [message('a'), message('b'), message('pending')];
    const open = jest.fn();
    render(rows, new Set(), undefined, undefined, undefined, undefined, {
      messageId: 'pending',
      open,
    });
    expect(latest('a')?.failureModelSwitch).toBeUndefined();
    expect(latest('b')?.failureModelSwitch).toBeUndefined();
    expect(latest('pending')?.failureModelSwitch).toBe(open);
    expect(seen.get('a')).toHaveLength(1);
    expect(seen.get('b')).toHaveLength(1);
    expect(seen.get('pending')).toHaveLength(1);

    render(rows, new Set(), undefined, undefined, undefined, undefined, undefined);
    expect(latest('pending')?.failureModelSwitch).toBeUndefined();
    expect(seen.get('a')).toHaveLength(1);
    expect(seen.get('b')).toHaveLength(1);
    expect(seen.get('pending')).toHaveLength(2);
  });
});
