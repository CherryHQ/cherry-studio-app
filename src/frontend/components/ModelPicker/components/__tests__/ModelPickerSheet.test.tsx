import { BottomSheet } from '@cherrystudio/ui/components';
import { useState } from 'react';
import { Pressable } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { ModelPickerSheet } from '../ModelPickerSheet';

jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ bottom: 34 }) }));

jest.mock('@cherrystudio/ui/components', () => ({
  Picker: jest.requireActual('@cherrystudio/ui/components').Picker,
  useSearchablePickerSheet: jest.requireActual('@cherrystudio/ui/components')
    .useSearchablePickerSheet,

  BottomSheet: ({ children }: { children: React.ReactNode }) => children,
}));

describe('ModelPickerSheet dismissal', () => {
  let tree: ReactTestRenderer;
  const onClose = jest.fn();
  const onReset = jest.fn();
  const sheet = () => tree.root.findByType(BottomSheet);

  function Harness() {
    const [open, setOpen] = useState(true);
    return (
      <>
        <Pressable testID="reopen" onPress={() => setOpen(true)} />
        <ModelPickerSheet
          open={open}
          title="Models"
          onClose={() => {
            onClose();
            setOpen(false);
          }}
          onReset={onReset}
        >
          {({ close, closeForNavigation, expand }) => (
            <>
              <Pressable testID="close" onPress={close} />
              <Pressable testID="close-nav" onPress={closeForNavigation} />
              <Pressable testID="expand" onPress={expand} />
            </>
          )}
        </ModelPickerSheet>
      </>
    );
  }

  const press = (testID: string) => act(() => tree.root.findByProps({ testID }).props.onPress());

  beforeEach(() => {
    jest.clearAllMocks();
    act(() => {
      tree = create(<Harness />);
    });
    press('expand');
  });

  afterEach(() => act(() => tree.unmount()));

  it('retains the expanded sheet during a controlled close and resets at settlement', () => {
    const expandedSheet = sheet();
    press('close');

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onReset).not.toHaveBeenCalled();
    expect(sheet()).toBe(expandedSheet);
    expect(sheet().props).toMatchObject({ open: false, size: 'full' });

    act(() => sheet().props.onClosed());
    expect(onReset).toHaveBeenCalledTimes(1);
    expect(tree.root.findAllByType(BottomSheet)).toHaveLength(0);

    press('reopen');
    expect(sheet().props).toMatchObject({ open: true, size: 'medium' });
  });

  it('handles interactive settlement with one close and one reset', () => {
    const { onClose: dismiss, onClosed } = sheet().props;
    // The native sheet sends both callbacks at settlement, before open changes.
    act(() => {
      dismiss();
      onClosed();
    });

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onReset).toHaveBeenCalledTimes(1);
    expect(tree.root.findAllByType(BottomSheet)).toHaveLength(0);

    press('reopen');
    expect(sheet().props).toMatchObject({ open: true, size: 'medium' });
  });

  it('resets stale size and filters when reopened before a controlled close settles', () => {
    press('close');
    expect(onReset).not.toHaveBeenCalled();
    expect(sheet().props).toMatchObject({ open: false, size: 'full' });

    const settleInterruptedClose = sheet().props.onClosed;
    press('reopen');
    act(() => settleInterruptedClose());
    expect(onReset).toHaveBeenCalledTimes(1);
    expect(sheet().props).toMatchObject({ open: true, size: 'medium' });
  });

  it('unmounts immediately on closeForNavigation so pushed routes are not covered by a closing sheet', () => {
    press('close-nav');
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onReset).toHaveBeenCalledTimes(1);
    expect(tree.root.findAllByType(BottomSheet)).toHaveLength(0);
  });
});
