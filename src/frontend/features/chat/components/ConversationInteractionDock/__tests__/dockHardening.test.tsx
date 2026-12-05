import type { PropsWithChildren } from 'react';
import { Text, View } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type { InteractionForm } from '@/shared/contracts/interaction';

import { formatDockDetailText, MAX_DOCK_DETAIL_LENGTH } from '../InteractionDockPrimitives';
import {
  canUseCompactFooter,
  compactLabelWeight,
  RemoteInteractionDock,
} from '../RemoteInteractionDock';

jest.mock('@cherrystudio/ui/components', () => {
  const { createElement } = jest.requireActual('react');
  const { Pressable, Text: RNText, TextInput, View: RNView } = jest.requireActual('react-native');
  return {
    BackgroundPressExclusion: ({ children }: PropsWithChildren) =>
      createElement(RNView, null, children),
    Button: Object.assign((props: object) => createElement(Pressable, props), { Label: RNText }),
    Input: TextInput,
    Spinner: () => null,
    Switch: () => null,
  };
});
jest.mock('@/frontend/components/MarkdownText', () => ({ MarkdownText: () => null }));
jest.mock('@/frontend/components/MessageDetail', () => ({ MessageDetailValue: () => null }));
jest.mock('@/frontend/components/TextChangePreview', () => ({ TextChangePreview: () => null }));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('react-native-keyboard-controller', () => ({
  KeyboardController: { dismiss: jest.fn(async () => undefined) },
  useReanimatedKeyboardAnimation: () => ({ height: { get: () => 0 }, progress: { get: () => 0 } }),
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ bottom: 34, left: 0, right: 0, top: 47 }),
}));
jest.mock('react-native-reanimated', () => ({
  __esModule: true,
  default: { View: jest.requireActual('react-native').View },
  useAnimatedStyle: (factory: () => object) => factory(),
}));

describe('compactFooter CJK/width budget', () => {
  it('weights CJK and fullwidth characters as 2 narrow units', () => {
    expect(compactLabelWeight('Cancel')).toBe(6);
    expect(compactLabelWeight('取消')).toBe(4);
    expect(compactLabelWeight('确认并继续执行')).toBe(14);
  });

  it('allows compact horizontal footer only for 2 short undecorated actions within 375px budget', () => {
    expect(
      canUseCompactFooter([
        { hasDecoration: false, label: 'Cancel' },
        { hasDecoration: false, label: 'Submit' },
      ]),
    ).toBe(true);

    expect(
      canUseCompactFooter([
        { hasDecoration: false, label: '取消' },
        { hasDecoration: false, label: '确认提交' },
      ]),
    ).toBe(true);

    // 3 actions never use single-row compact footer on 375px.
    expect(
      canUseCompactFooter([
        { hasDecoration: false, label: 'No' },
        { hasDecoration: false, label: 'Later' },
        { hasDecoration: false, label: 'Yes' },
      ]),
    ).toBe(false);

    // Long CJK labels exceed combined width budget (14 + 14 = 28 > 26).
    expect(
      canUseCompactFooter([
        { hasDecoration: false, label: '放弃当前修改内容' },
        { hasDecoration: false, label: '确认并保存全部' },
      ]),
    ).toBe(false);

    // Single label over max single weight (18 > 16).
    expect(
      canUseCompactFooter([
        { hasDecoration: false, label: 'No' },
        { hasDecoration: false, label: 'Continue anyway now' },
      ]),
    ).toBe(false);

    // Decorated actions always stack.
    expect(
      canUseCompactFooter([
        { hasDecoration: true, label: 'No' },
        { hasDecoration: false, label: 'Yes' },
      ]),
    ).toBe(false);
  });
});

describe('formatDockDetailText', () => {
  it('passes short text and JSON through intact', () => {
    expect(formatDockDetailText('hello')).toBe('hello');
    expect(formatDockDetailText({ ok: true })).toBe('{\n  "ok": true\n}');
  });

  it('truncates oversized strings and JSON payloads at MAX_DOCK_DETAIL_LENGTH', () => {
    const huge = 'x'.repeat(MAX_DOCK_DETAIL_LENGTH + 500);
    const formatted = formatDockDetailText(huge);
    expect(formatted.length).toBeLessThan(huge.length);
    expect(formatted.startsWith('x'.repeat(32))).toBe(true);
    expect(formatted).toContain(`(${huge.length} chars)`);

    const smallCap = formatDockDetailText({ payload: 'abcdefghij' }, 10);
    expect(smallCap).toContain('chars)');
  });

  it('handles circular references without throwing', () => {
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    expect(formatDockDetailText(circular)).toBe('[object Object]');
  });
});

describe('RemoteInteractionDock optimistic dismissal recovery', () => {
  let renderer: ReactTestRenderer;
  afterEach(() => act(() => renderer?.unmount()));

  const approvalForm: InteractionForm = {
    version: 1,
    formType: 'local-permission',
    title: 'Run shell command',
    dismissActionId: 'deny',
    actions: [
      { id: 'allow', label: 'Allow', tone: 'primary', submitMode: 'always' },
      { id: 'deny', label: 'Deny', tone: 'destructive', submitMode: 'always', isDismiss: true },
    ],
  };

  it('rolls back optimistic dismissal when onRespond rejects and restores visibility', async () => {
    const onDismissedChange = jest.fn();
    const onRespond = jest.fn(async () => {
      throw new Error('network error');
    });

    act(() => {
      renderer = create(
        <RemoteInteractionDock
          collapsed={false}
          disabled={false}
          form={approvalForm}
          onCollapse={() => undefined}
          onDismissedChange={onDismissedChange}
          onRespond={onRespond}
          open
        />,
      );
    });

    const denyButton = renderer.root.findByProps({ testID: 'remote-interaction-action-deny' });
    await act(async () => {
      denyButton.props.onPress();
    });

    expect(onDismissedChange).toHaveBeenNthCalledWith(1, true);
    expect(onDismissedChange).toHaveBeenNthCalledWith(2, false);
    expect(
      renderer.root.findAllByProps({ testID: 'remote-interaction-sheet' }).length,
    ).toBeGreaterThan(0);
    const errorTexts = renderer.root
      .findAllByType(Text)
      .filter((node) => node.props.children === 'chat.question.failed');
    expect(errorTexts).toHaveLength(1);
  });

  it('clears local dismissed state when closed and reopened by host', async () => {
    const onRespond = jest.fn(async () => 'applied' as const);

    act(() => {
      renderer = create(
        <RemoteInteractionDock
          collapsed={false}
          disabled={false}
          form={approvalForm}
          onCollapse={() => undefined}
          onRespond={onRespond}
          open
        />,
      );
    });

    const denyButton = renderer.root.findByProps({ testID: 'remote-interaction-action-deny' });
    await act(async () => {
      denyButton.props.onPress();
    });
    expect(renderer.root.findAllByType(View)).toHaveLength(0);

    act(() => {
      renderer.update(
        <RemoteInteractionDock
          collapsed={false}
          disabled={false}
          form={approvalForm}
          onCollapse={() => undefined}
          onRespond={onRespond}
          open={false}
        />,
      );
    });

    act(() => {
      renderer.update(
        <RemoteInteractionDock
          collapsed={false}
          disabled={false}
          form={approvalForm}
          onCollapse={() => undefined}
          onRespond={onRespond}
          open
        />,
      );
    });

    expect(
      renderer.root.findAllByProps({ testID: 'remote-interaction-sheet' }).length,
    ).toBeGreaterThan(0);
  });
});
