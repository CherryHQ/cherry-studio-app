import { Text } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { ConversationStatus, resolveConversationStatusActions } from '../ConversationStatus';

jest.mock('react-native-reanimated', () => jest.requireActual('react-native-reanimated/mock'));

jest.mock('@cherrystudio/ui/components', () => {
  const { createElement, isValidElement } = jest.requireActual('react');
  const { Pressable, Text: RNText } = jest.requireActual('react-native');
  const extractLabel = (node: unknown): string => {
    if (typeof node === 'string') return node;
    if (isValidElement(node)) {
      return extractLabel((node as { props?: { children?: unknown } }).props?.children);
    }
    return '';
  };
  return {
    RecoveryNotice: jest.requireActual('@cherrystudio/ui/components').RecoveryNotice,

    Typography: jest.requireActual('@cherrystudio/ui/components').Typography,
    Button: Object.assign(
      ({ children, onPress }: { children: unknown; onPress?: () => void }) =>
        createElement(
          Pressable,
          { onPress, testID: `status-btn-${extractLabel(children)}` },
          typeof children === 'string' ? createElement(RNText, null, children) : children,
        ),
      { Label: RNText },
    ),
  };
});
jest.mock('@cherrystudio/ui/utils', () => ({
  cn: (...values: (string | undefined)[]) => values.filter(Boolean).join(' '),
}));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

describe('resolveConversationStatusActions', () => {
  it('shows no actions when enabled', () => {
    expect(
      resolveConversationStatusActions(
        { state: 'enabled' },
        { hasOpenDeviceSettings: true, hasReconnect: true },
      ),
    ).toEqual({
      showOpenDeviceSettings: false,
      showReconnect: false,
      showRepair: false,
    });
  });

  it('enables reconnect for disconnected, offline, and unreachable states', () => {
    for (const reason of ['disconnected', 'offline', 'unreachable'] as const) {
      expect(
        resolveConversationStatusActions(
          { state: 'disabled', reason },
          { hasOpenDeviceSettings: true, hasReconnect: true },
        ).showReconnect,
      ).toBe(true);
    }

    expect(
      resolveConversationStatusActions(
        { state: 'disabled', reason: 'synchronizing' },
        { hasOpenDeviceSettings: true, hasReconnect: true },
      ),
    ).toEqual({
      showOpenDeviceSettings: false,
      showReconnect: false,
      showRepair: false,
    });
  });

  it('enables repair for retired, needs-repair, and not-authorized', () => {
    for (const reason of ['retired', 'needs-repair', 'not-authorized'] as const) {
      expect(
        resolveConversationStatusActions(
          { state: 'disabled', reason },
          { hasOpenDeviceSettings: true, hasReconnect: true },
        ).showRepair,
      ).toBe(true);
    }
  });
});

describe('ConversationStatus rendering', () => {
  let renderer: ReactTestRenderer;
  afterEach(() => act(() => renderer?.unmount()));

  it('renders reconnect and device settings buttons for offline status with 2-line text cap', () => {
    const onReconnect = jest.fn();
    const onOpenDeviceSettings = jest.fn();

    act(() => {
      renderer = create(
        <ConversationStatus
          availability={{ state: 'disabled', reason: 'offline' }}
          onOpenDeviceSettings={onOpenDeviceSettings}
          onReconnect={onReconnect}
          onRepair={() => undefined}
        />,
      );
    });

    const statusText = renderer.root
      .findAllByType(Text)
      .find((node) => node.props.children === 'remoteAgent.disconnected');
    expect(statusText?.props.numberOfLines).toBe(2);

    const reconnectButton = renderer.root.findAllByProps({
      testID: 'status-btn-remoteAgent.reconnect',
    })[0];
    expect(reconnectButton).toBeDefined();
    act(() => {
      reconnectButton.props.onPress();
    });
    expect(onReconnect).toHaveBeenCalledTimes(1);

    const settingsButton = renderer.root.findAllByProps({
      testID: 'status-btn-settings.deviceConnections.title',
    })[0];
    expect(settingsButton).toBeDefined();
    act(() => {
      settingsButton.props.onPress();
    });
    expect(onOpenDeviceSettings).toHaveBeenCalledTimes(1);
  });
});
