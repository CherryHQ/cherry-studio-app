import { Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { layoutWidths } from '../content-width';
import { ReadingFrame } from '../reading-frame';

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: jest.fn(() => ({ left: 18, right: 12 })),
}));

it('defers safe area reads when the navigator calls its layout callback for each route', () => {
  const screenLayout = ReadingFrame;
  const first = screenLayout({ children: <Text>List</Text> });
  const second = screenLayout({ children: <Text>Detail</Text> });
  expect(useSafeAreaInsets).not.toHaveBeenCalled();

  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(
      <>
        {first}
        {second}
      </>,
    );
  });
  const views = renderer.root.findAllByType(View);
  expect(views[0]!.props.style).toEqual({ paddingLeft: 18, paddingRight: 12 });
  expect(views[1]!.props).toMatchObject({
    collapsable: false,
    style: { maxWidth: layoutWidths.reading },
  });
  expect(renderer.root.findAllByType(Text)).toHaveLength(2);
  act(() => renderer.unmount());
});
