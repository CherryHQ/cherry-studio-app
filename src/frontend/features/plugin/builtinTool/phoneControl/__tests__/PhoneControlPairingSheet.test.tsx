import * as Clipboard from 'expo-clipboard';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type { PhoneControlState } from '@/shared/contracts/phoneControl';

import { PhoneControlPairingSheet } from '../PhoneControlPairingSheet';

const mockPhone = {
  getHelperLaunchCommand: jest.fn<Promise<string | null>, []>(),
  getSnapshot: () => ({ lastSelfCheck: null }),
};
jest.mock('@/frontend/data', () => ({ useBackendModule: () => mockPhone }));
jest.mock('expo-clipboard', () => ({
  setStringAsync: jest.fn(async () => true),
}));
jest.mock('expo-router', () => ({
  useFocusEffect: (effect: () => void | (() => void)) => {
    jest.requireActual<typeof import('react')>('react').useEffect(effect, [effect]);
  },
}));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, params?: { hours?: number; seconds?: number }) =>
      params?.hours != null
        ? `${key} ${params.hours}`
        : params?.seconds != null
          ? `${key} ${params.seconds}`
          : key,
  }),
}));
jest.mock('@cherrystudio/ui/components', () => ({
  BottomSheet: 'Sheet',
  Button: Object.assign(
    ({ children, ...props }: { children?: React.ReactNode }) =>
      jest.requireActual('react').createElement('Button', props, children),
    { Label: 'Label' },
  ),
  DisclosureChevron: 'Chevron',
  Badge: jest.requireActual('@cherrystudio/ui/components').Badge,
  Glyph: 'Glyph',
  Section: { Item: 'Item', Callout: 'Callout' },
  SheetContent: 'SheetContent',
  Spinner: 'Spinner',
  Typography: jest.requireActual('@cherrystudio/ui/components').Typography,
  useToast: () => ({ toast: { show: jest.fn() } }),
}));
jest.mock('@cherrystudio/ui/layout', () => ({
  ActionRow: 'ActionRow',
  CardContainer: 'Card',
  ContentStack: 'Stack',
  Inline: 'Inline',
}));
jest.mock('../WirelessPairingForm', () => ({ WirelessPairingForm: () => null }));

test('shows the 24-hour USB bootstrap command, copies it cleanly, and rotates on manual refresh', async () => {
  let renderer: ReactTestRenderer | undefined;
  const text = () =>
    renderer!.root
      .findAll((node) => typeof node.type === 'string' && typeof node.props.children === 'string')
      .map((node) => node.props.children);
  const state = {
    pairingStatus: { phase: 'failed', message: 'helper_attach_failed', updatedAt: 1 },
    lastSelfCheck: null,
  } as PhoneControlState;
  mockPhone.getHelperLaunchCommand
    .mockResolvedValueOnce('first command')
    .mockResolvedValueOnce('new command');
  try {
    await act(async () => {
      renderer = create(
        <PhoneControlPairingSheet
          initialManual
          onClosed={jest.fn()}
          refresh={jest.fn()}
          state={state}
        />,
      );
    });
    expect(text()).toContain('phoneControl.setup.pairing.helperFailed');
    expect(text()).toContain('first command');
    expect(text()).toContain('phoneControl.helper.validForHours 24');
    expect(mockPhone.getHelperLaunchCommand).toHaveBeenCalledTimes(1);

    await act(async () => {
      renderer!.root.findByProps({ testID: 'phone-control-usb-copy' }).props.onPress();
    });
    expect(Clipboard.setStringAsync).toHaveBeenCalledWith('first command');

    await act(async () => {
      renderer!.root.findByProps({ testID: 'phone-control-usb-refresh' }).props.onPress();
    });
    expect(text()).toContain('new command');
    expect(text()).toContain('phoneControl.helper.validForHours 24');
  } finally {
    act(() => renderer?.unmount());
  }
});
