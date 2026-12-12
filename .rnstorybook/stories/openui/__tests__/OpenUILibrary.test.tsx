import { Text } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { calculatorPrompt, coffee, video } from '../examples';
import { renderOpenUI } from '../OpenUILibrary';

jest.mock('@cherrystudio/ui/components', () => ({
  BarChart: 'BarChart',
  Input: 'Input',
  Slider: 'Slider',
}));

let renderer: ReactTestRenderer;
const block = (source: string) => (
  <>{renderOpenUI({ source, fallback: <Text>Original fence</Text> })}</>
);

function mount(source: string) {
  act(() => {
    renderer = create(block(source));
  });
  return renderer.root;
}

afterEach(() => {
  if (renderer) act(() => renderer.unmount());
});

test('slider and text input update the same binding, metrics and chart through OpenUI', () => {
  const root = mount(coffee);
  const price = () => root.findAllByType('Slider')[0].props;
  const input = () => root.findAllByType('Input')[0].props;
  const values = () =>
    root.findByType('BarChart').props.points.map((point: { value: number }) => point.value);

  expect(values()).toEqual([750, 550]);
  expect(root.findByProps({ children: 200 })).toBeDefined();
  expect(root.findByProps({ children: 30 })).toBeDefined();
  act(() => price().onValueChange(5));
  expect(input().value).toBe('5');
  expect(root.findByProps({ children: 'No break-even' })).toBeDefined();
  expect(values()).toEqual([250, 550]);
  act(() => input().onChangeText('31'));
  expect(input().invalid).toBe(true);
  expect(price().value).toBe(5);
  act(() => input().onEndEditing());
  expect(input().value).toBe('5');
  act(() => input().onChangeText('12'));
  expect(price().value).toBe(12);
  expect(root.findByProps({ children: 43 })).toBeDefined();
  expect(values()).toEqual([600, 550]);
  act(() => renderer.update(block(coffee)));
  expect(price().value).toBe(12);
});

test('replacing a program resets local bindings and uses its own formula', () => {
  const previous = mount(coffee);
  act(() => previous.findAllByType('Slider')[0].props.onValueChange(12));
  act(() => renderer.update(block(video)));
  const root = renderer.root;
  expect(root.findAllByType('Slider')[0].props.value).toBe(8);
  expect(root.findByProps({ children: 60 })).toBeDefined();
  act(() => root.findAllByType('Slider')[1].props.onValueChange(120));
  expect(root.findByProps({ children: 120 })).toBeDefined();
});

test('a chart reads array bindings after the renderer initializes their defaults', () => {
  const root = mount(`root = Card("Plan", [plot])
$labels = ["Actual", "Target"]
$amounts = [2, 5]
plot = Bars("Units", $labels, $amounts)`);
  expect(root.findByType('BarChart').props.accessibilityValueText).toBe('Target · 5');
});

test('a selection that disappears falls back to the current last bar', () => {
  const root = mount(`root = Card("Plan", [count, plot])
$n = 3
count = Parameter("Count", $n, 2, 3)
plot = Bars("Units", $n > 2 ? ["A", "B", "C"] : ["A", "B"], $n > 2 ? [1, 2, 3] : [1, 2])`);
  const chart = () => root.findByType('BarChart').props;
  act(() => chart().onSelectIndex(2));
  expect(chart().selectedIndex).toBe(2);
  act(() => root.findByType('Slider').props.onValueChange(2));
  expect(chart().accessibilityValueText).toBe('B · 2');
  expect(chart().selectedIndex).toBeUndefined();
  act(() => root.findByType('Slider').props.onValueChange(3));
  expect(chart().selectedIndex).toBeUndefined();
});

test.each(['-1, 5', '0.5, 10.5', '0, 1000001', '2, 2'])(
  'rejects unsupported parameter bounds %s before showing the slider',
  (bounds) => {
    const root = mount(`root = Card("Plan", [count])
$n = 2
count = Parameter("Count", $n, ${bounds})`);
    expect(root.findAllByType('Slider')).toHaveLength(0);
    expect(root.findAllByType('Input')).toHaveLength(0);
  },
);

test('out-of-range and fractional slider updates preserve the last valid calculation', () => {
  const root = mount(video);
  const slider = () => root.findAllByType('Slider')[0].props;
  for (const value of [101, 2.5, NaN]) {
    act(() => slider().onValueChange(value));
    expect(slider().value).toBe(8);
    expect(root.findByProps({ children: 60 })).toBeDefined();
  }
});

test.each(['', 'root = Unknown("x")', 'root = Card("Bad", [missing])', 'x'.repeat(8193)])(
  'keeps the code fallback for unsupported programs %#',
  (program) => {
    expect(mount(program).findByProps({ children: 'Original fence' })).toBeDefined();
  },
);

test('generates the model instructions from the same component definitions', () => {
  const prompt = calculatorPrompt();
  for (const name of ['Card', 'Metric', 'Bars', 'Parameter']) expect(prompt).toContain(name + '(');
  expect(prompt).toContain('```openui-lang');
  expect(prompt).not.toContain('ONLY the changed/new statements');
  expect(prompt).toContain('complete, self-contained');
});
