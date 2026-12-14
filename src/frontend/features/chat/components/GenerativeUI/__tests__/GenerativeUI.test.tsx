import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { generativeUI, generativeUIExample } from '@/shared/data/types/generativeUI';

import { GenerativeUI } from '..';
import { components } from '../library';
import { readProgram } from '../program';

jest.mock('@cherrystudio/ui/components', () => ({
  BarChart: 'BarChart',
  LineChart: 'LineChart',
  Input: 'Input',
  Slider: 'Slider',
  Switch: 'Switch',
  Typography: {
    Body: 'Body',
    Heading: 'Heading',
    Description: 'Description',
    SubsectionTitle: 'Result',
  },
  InteractionCard: { Option: 'Option' },
  SelectField: Object.assign(() => null, {
    Label: 'Label',
    Value: 'Value',
    ValueText: 'ValueText',
  }),
  Chip: { Tag: 'Tag', Label: 'Label' },
}));
jest.mock('@cherrystudio/ui/layout', () => ({
  CardContainer: 'Card',
  ContentStack: 'Stack',
  Inline: 'Inline',
}));
jest.mock('@logger', () => ({ loggerService: { withContext: () => ({ error: jest.fn() }) } }));

const coffee = `root = Card("Coffee stand", [price,cups,amount,plot])
$price = 15
$cups = 50
price = Slider("Price", $price, 5, 30)
cups = Input("Cups", $cups, 1, 100)
sales = $price * $cups
cost = 300 + 5 * $cups
amount = Metric("Break-even", $price > 5 ? @Ceil(300 / ($price - 5)) : "N/A")
plot = BarChart("Daily", ["Sales","Costs"], [sales,cost])`;

let renderer: ReactTestRenderer;
function block(source: string) {
  return <GenerativeUI source={source} fallback={<>{'Original'}</>} />;
}
function mount(source: string) {
  act(() => {
    renderer = create(block(source));
  });
  return renderer.root;
}
afterEach(() => {
  if (renderer) act(() => renderer.unmount());
});

test('all registered signatures match the shared catalog in positional order', () => {
  for (const [key, definition] of Object.entries(components)) {
    expect(definition.name).toBe(key);
    expect(Object.keys(definition.props.shape)).toEqual(
      generativeUI[definition.name as keyof typeof generativeUI],
    );
  }
});

test('direct bindings wait for the initial state before rendering', () => {
  const root = mount(`root = Card("Budget", [days,total,plot])
$days = 3
days = Slider("Days", $days, 1, 14)
total = Metric("Current", $days)
plot = LineChart("Period", ["A","B"], [$days,5])`);
  expect(root.findByType('Result').props.children).toBe(3);
  act(() => root.findByType('Slider').props.onValueChange(7));
  expect(root.findByType('LineChart').props.points[0].value).toBe(7);
});

test('the entire numeric input reaches validation even one digit above the limit', () => {
  const root = mount(coffee.replace('1, 100)', '1, 1000000)'));
  const input = () => root.findByType('Input').props;
  act(() => input().onChangeText('10000000'.slice(0, input().maxLength)));
  expect(input().invalid).toBe(true);
  expect(root.findByType('BarChart').props.points[0].value).toBe(750);
});

test.each(['2 ^ 3', '1,500', '(1,500)', '2 : 3', '2 3', '2^', '1 +', '1.2.3'])(
  'rejects partially parsed expressions %s',
  (formula) => {
    expect(
      readProgram(`root = Card("Growth", [Metric("Result", total)])
total = ${formula}`),
    ).toBeNull();
  },
);

test('native controls recalculate through the real OpenUI runtime', () => {
  expect(readProgram(coffee)).toBeTruthy();
  const root = mount(coffee);
  const slider = () => root.findByType('Slider').props;
  const input = () => root.findByType('Input').props;
  const chart = () => root.findByType('BarChart').props.points;
  expect(chart()[0].value).toBe(750);
  expect(root.findByType('Result').props.children).toBe(30);
  act(() => slider().onValueChange(5));
  expect(root.findByType('Result').props.children).toBe('N/A');
  act(() => input().onChangeText('101'));
  expect(input().invalid).toBe(true);
  expect(chart()[0].value).toBe(250);
  act(() => input().onChangeText('80'));
  expect(chart()[0].value).toBe(400);
  act(() => renderer.update(block(coffee.replace('15', '20'))));
  expect(slider().value).toBe(20);
});

test('switches, multi-selection and nested layouts use separate bindings', () => {
  const root = mount(`root = Card("Plan", [Stack([toggle,choice]),Row([result,Badge("OK")])])
$enabled = true
$items = [1]
toggle = Switch("Use", $enabled)
choice = CheckboxGroup("Extras", $items, ["A","B"])
result = Metric("Total", $enabled ? 5 : 0)`);
  act(() => root.findByType('Switch').props.onValueChange(false));
  expect(root.findByType('Result').props.children).toBe(0);
  const options = () => root.findAllByType('Option');
  expect(options()[1].props.selected).toBe(true);
  act(() => options()[0].props.onPress());
  expect(options().every((o) => o.props.selected)).toBe(true);
});

test.each([
  '',
  'x'.repeat(8193),
  'root = Unknown("x")',
  'root = Card("Bad",[missing])',
  'root = Card("Bad",[root])',
  coffee + '\nextra = Query("x")',
  coffee + '\nextra = Mutation("x")',
  coffee.replace('15', '45'),
  coffee.replace('@Ceil', '@Each'),
  coffee.replace('sales,cost', 'sales'),
  coffee.replace('price,cups', 'price,price'),
  coffee.replace('sales = $price', 'sales = sales'),
  coffee.replace('5, 30', '10, 10'),
  coffee.slice(0, -2),
  'root = Card("Bad", [x])\nx = Stack([x,x,x])',
  'root = Card("Bad",[Text(@OpenUrl("x"))])',
])('rejects unsupported input before mounting the runtime %#', (source) => {
  expect(readProgram(source)).toBeNull();
  mount(source);
  expect(renderer.toJSON()).toBe('Original');
});

test('the exact example offered to the model is executable', () => {
  const root = mount(generativeUIExample);
  act(() => root.findByType('Slider').props.onValueChange(7));
  expect(root.findByType('Result').props.children).toBe(630);
});

test('a negative derived bar leaves inputs usable through recycling and recovers in place', () => {
  const source = `root = Card("Budget", [days,plot])
$days = 5
days = Slider("Days", $days, 0, 20)
plot = BarChart("Period", ["Remaining","Limit"], [10 - $days,8])`;
  const card = <GenerativeUI source={source} scope="remaining" fallback={<>Original</>} />;
  act(() => {
    renderer = create(card);
  });
  const slider = () => renderer.root.findByType('Slider').props;
  act(() => slider().onValueChange(11));
  expect(renderer.root.findAllByType('BarChart')).toHaveLength(0);
  expect(
    renderer.root.findAllByType('Description').map((item) => item.children.join('')),
  ).toContain('Remaining · -1');
  expect(slider().value).toBe(11);
  act(() => renderer.update(<></>));
  act(() => renderer.update(card));
  expect(slider().value).toBe(11);
  act(() => slider().onValueChange(7));
  expect(renderer.root.findByType('BarChart').props.points[0].value).toBe(3);
});

test('restores only the addressed card after list recycling and recalculates the chart', () => {
  const card = (scope: string, source = coffee) => (
    <GenerativeUI source={source} scope={scope} fallback={<>Original</>} />
  );
  act(() => {
    renderer = create(card('session/message/answer:0/0'));
  });
  const slider = () => renderer.root.findByType('Slider').props;
  act(() => slider().onValueChange(9));
  for (const scope of [
    'other/message/answer:0/0',
    'session/branch/answer:0/0',
    'session/message/answer:1/0',
    'session/message/answer:0/2',
  ]) {
    act(() => renderer.update(card(scope)));
    expect(slider().value).toBe(15);
  }
  act(() => renderer.update(card('session/message/answer:0/0', coffee.replace('15', '18'))));
  expect(slider().value).toBe(18);
  act(() => renderer.update(card('session/message/answer:0/0')));
  expect(slider().value).toBe(9);
  expect(renderer.root.findByType('BarChart').props.points[0].value).toBe(450);
});
