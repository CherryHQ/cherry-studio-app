import { Text } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type { PhoneControlState } from '@/shared/contracts/phoneControl';

import { PhoneControlPairingSheet } from '../PhoneControlPairingSheet';

const mockPhone = {
  getHelperLaunchCommand: jest.fn<Promise<string | null>, []>(),
  getSnapshot: () => ({ lastSelfCheck: null }),
};
jest.mock('@/frontend/data', () => ({ useBackendModule: () => mockPhone }));
jest.mock('expo-router', () => ({
  useFocusEffect: (effect: () => void | (() => void)) => {
    jest.requireActual<typeof import('react')>('react').useEffect(effect, [effect]);
  },
}));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, params?: { seconds: number }) => params?.seconds ?? key,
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
  Section: { Item: 'Item' },
  Surface: 'Surface',
  useToast: () => ({ toast: { show: jest.fn() } }),
}));
jest.mock('../WirelessPairingForm', () => ({ WirelessPairingForm: () => null }));

test('expires the USB command and starts a new 120-second window only after a manual refresh', async () => {
  jest.useFakeTimers();
  let renderer: ReactTestRenderer | undefined;
  const text = () => renderer!.root.findAllByType(Text).map((node) => String(node.props.children));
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
    expect(text()).toContain('120');
    act(() => jest.advanceTimersByTime(119_000));
    expect(text()).toContain('1');
    act(() => jest.advanceTimersByTime(1000));
    expect(text()).not.toContain('first command');
    expect(text()).toContain('phoneControl.helper.expired');
    expect(mockPhone.getHelperLaunchCommand).toHaveBeenCalledTimes(1);
    await act(async () => {
      renderer!.root.findByProps({ testID: 'phone-control-usb-refresh' }).props.onPress();
    });
    expect(text()).toContain('new command');
    expect(text()).toContain('120');
    expect(text()).not.toContain('phoneControl.helper.expired');
  } finally {
    act(() => renderer?.unmount());
    jest.useRealTimers();
  }
});
