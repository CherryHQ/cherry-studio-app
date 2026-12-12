import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type { PhoneControlSelfCheck } from '@/shared/contracts/phoneControl';

import { usePhoneControlSelfCheck } from '../usePhoneControlSelfCheck';

jest.mock('expo-router', () => ({
  useFocusEffect: (effect: () => void | (() => void)) => {
    const { useEffect } = jest.requireActual<typeof import('react')>('react');
    useEffect(effect, [effect]);
  },
}));

const disconnected = {
  canCreateVirtualDisplay: true,
  helperConnected: false,
  helperStatus: 'disconnected',
} as PhoneControlSelfCheck;
const connected = { ...disconnected, helperConnected: true, helperStatus: 'connected' as const };

function setup() {
  const check = jest.fn(async () => disconnected);
  const reconnect = jest.fn(async () => true);
  let root: ReactTestRenderer | undefined;
  function Probe({ allow }: { allow: boolean }) {
    usePhoneControlSelfCheck(check, allow ? reconnect : undefined);
    return null;
  }
  return {
    check,
    reconnect,
    render: (allow: boolean) =>
      act(async () => {
        if (root) root.update(<Probe allow={allow} />);
        else root = create(<Probe allow={allow} />);
      }),
    close: () => act(async () => root?.unmount()),
  };
}

test('list-style checks remain read-only, opting in reconnects then refreshes once', async () => {
  const task = setup();
  await task.render(false);
  expect(task.check).toHaveBeenCalledTimes(1);
  expect(task.reconnect).not.toHaveBeenCalled();
  task.check.mockResolvedValueOnce(disconnected).mockResolvedValueOnce(connected);
  await task.render(true);
  expect(task.reconnect).toHaveBeenCalledTimes(1);
  expect(task.check).toHaveBeenCalledTimes(3);
  await task.close();
});

test('does not reconnect when permission to do so changes during the initial check', async () => {
  const task = setup();
  const pending = Promise.withResolvers<PhoneControlSelfCheck>();
  task.check.mockReturnValueOnce(pending.promise);
  await task.render(true);
  await task.render(false);
  await act(async () => pending.resolve(disconnected));
  expect(task.check).toHaveBeenCalledTimes(2);
  expect(task.reconnect).not.toHaveBeenCalled();
  await task.close();
});

test.each([connected, { ...disconnected, canCreateVirtualDisplay: false }])(
  'skips privileged work when already connected or unsupported (%j)',
  async (capabilities) => {
    const task = setup();
    task.check.mockResolvedValue(capabilities);
    await task.render(true);
    expect(task.reconnect).not.toHaveBeenCalled();
    await task.close();
  },
);
