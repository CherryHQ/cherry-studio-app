import { EdgeScrim } from '@cherrystudio/ui/materials';
import { LinearGradient } from 'expo-linear-gradient';
import { View } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

jest.mock('expo-linear-gradient', () => ({ LinearGradient: 'LinearGradient' }));
jest.mock('uniwind', () => ({
  useResolveClassNames: (className: string) => ({ backgroundColor: className }),
  withUniwind: (component: unknown) => component,
}));

let renderer: ReactTestRenderer;

afterEach(() => act(() => renderer.unmount()));

it('defaults to a non-interactive vertical fade in the host background color', () => {
  act(() => {
    renderer = create(<EdgeScrim />);
  });

  expect(renderer.root.findByType(LinearGradient).props).toMatchObject({
    colors: ['bg-background', 'bg-background/0'],
    start: { x: 0.5, y: 0 },
    end: { x: 0.5, y: 1 },
    pointerEvents: 'none',
  });
});

it.each([
  ['top-to-bottom', { x: 0.5, y: 0 }, { x: 0.5, y: 1 }],
  ['bottom-to-top', { x: 0.5, y: 1 }, { x: 0.5, y: 0 }],
  ['left-to-right', { x: 0, y: 0.5 }, { x: 1, y: 0.5 }],
  ['right-to-left', { x: 1, y: 0.5 }, { x: 0, y: 0.5 }],
] as const)('fades from the chosen color in the %s direction', (direction, start, end) => {
  act(() => {
    renderer = create(<EdgeScrim color="surface" direction={direction} />);
  });

  expect(renderer.root.findByType(LinearGradient).props).toMatchObject({
    colors: ['surface', 'transparent'],
    start,
    end,
  });
});

it('keeps a matching clear stop and lets explicit gradient values override shorthand', () => {
  act(() => {
    renderer = create(<EdgeScrim color="surface" transparentColor="clear" />);
  });
  expect(renderer.root.findByType(LinearGradient).props.colors).toEqual(['surface', 'clear']);

  act(() => {
    renderer.update(
      <EdgeScrim
        className="absolute"
        color="ignored"
        colors={['clear', 'card', 'card']}
        direction="right-to-left"
        end={{ x: 1, y: 1 }}
        locations={[0, 0.62, 1]}
        pointerEvents="box-none"
        start={[0, 0]}
        style={[{ height: 32 }, { opacity: 0.5 }]}
        testID="overlay"
      >
        <View testID="action" />
      </EdgeScrim>,
    );
  });

  const gradient = renderer.root.findByType(LinearGradient);
  expect(gradient.props).toMatchObject({
    className: 'absolute',
    colors: ['clear', 'card', 'card'],
    end: { x: 1, y: 1 },
    locations: [0, 0.62, 1],
    pointerEvents: 'box-none',
    start: [0, 0],
    style: [{ height: 32 }, { opacity: 0.5 }],
    testID: 'overlay',
  });
  expect(gradient.findByType(View).props.testID).toBe('action');
});
