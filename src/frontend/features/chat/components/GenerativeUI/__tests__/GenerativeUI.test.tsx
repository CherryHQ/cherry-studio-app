import { Analytics, ContentList } from '@cherrystudio/ui/components';
import { Renderer } from '@openuidev/react-lang';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { readProgram } from '@/frontend/components/Message/interactive';
import { cardComponents, cardDefinitions, cardExamples } from '@/shared/data/types/generativeUI';

import { GenerativeUI } from '..';
import { ChatContinuationContext } from '../../../context/ChatContinuationContext';
import { readPluginMentions } from '../../ChatInput/utils/pluginMentions';
import { readSkillMentions } from '../../ChatInput/utils/skillMentions';
import { library } from '../library';

const mockCardRender = jest.fn();

function MockCard({
  children,
}: React.PropsWithChildren<{ title?: string; busy?: boolean; loadingLabel?: string }>) {
  mockCardRender();
  return <>{children}</>;
}

const mockPreserveReadingPosition = jest.fn();
jest.mock('@test/cherry-ui/message-list-disclosure', () => ({
  useMessageListDisclosureToggle: () => mockPreserveReadingPosition,
}));
jest.mock('@test/cherry-ui/content-stack', () => ({ ContentStack: 'Stack', Inline: 'Inline' }));
jest.mock('@test/cherry-ui/accordion', () => ({
  Accordion: Object.assign(({ children }: React.PropsWithChildren) => <>{children}</>, {
    Item: 'Item',
    Trigger: 'Trigger',
    Content: 'Content',
  }),
}));
jest.mock('@test/cherry-ui/analytics-details', () => ({ Columns: 'Columns', Value: 'Value' }));
jest.mock('@test/cherry-ui/badge', () => ({
  Badge: {
    Inline: ({ label, tone }: { label: string; tone?: string }) => {
      const { createElement } = jest.requireActual<typeof import('react')>('react');
      return createElement('Label', { tone }, label);
    },
  },
}));
jest.mock('@test/cherry-ui/button', () => ({ Button: 'Button' }));
jest.mock('@test/cherry-ui/card-fields', () => ({ NumberedOptionRow: 'Option' }));
jest.mock('@test/cherry-ui/charts', () => ({
  AreaChart: 'AreaChart',
  BarChart: 'BarChart',
  RankingBarChart: 'RankingBarChart',
  DonutChart: 'DonutChart',
  LineChart: 'LineChart',
  SparklineChart: 'SparklineChart',
}));
jest.mock('@test/cherry-ui/chip', () => ({ Chip: { Selectable: 'FilterChoice' } }));
jest.mock('@test/cherry-ui/date-range-picker', () => ({ DateRangePicker: 'DateRangePicker' }));
jest.mock('@test/cherry-ui/glyph', () => ({ Glyph: 'Glyph' }));
jest.mock('@test/cherry-ui/image', () => ({ Image: 'Image' }));
jest.mock('@test/cherry-ui/tactile-pressable', () => ({ TactilePressable: 'TactilePressable' }));
jest.mock('@test/cherry-ui/input', () => ({ Input: 'Input' }));
jest.mock('@test/cherry-ui/notice-line', () => ({ NoticeLine: 'NoticeLine' }));
jest.mock('@test/cherry-ui/page-controls', () => ({ PageControls: 'PageControls' }));
jest.mock('@test/cherry-ui/progress-bar', () => ({ ProgressBar: 'ProgressBar' }));
jest.mock('@test/cherry-ui/section', () => ({ Section: { Separator: 'Separator' } }));
jest.mock('@test/cherry-ui/select-field', () => ({
  SelectField: Object.assign(({ children }: React.PropsWithChildren) => <>{children}</>, {
    Label: 'Label',
    Value: 'Value',
    ValueText: 'ValueText',
  }),
}));
jest.mock('@test/cherry-ui/slider', () => ({ Slider: 'Slider' }));
jest.mock('@test/cherry-ui/stepper', () => ({ Stepper: 'Stepper' }));
jest.mock('@test/cherry-ui/switch', () => ({ Switch: 'Switch' }));
jest.mock('@test/cherry-ui/tabs', () => ({ Tabs: 'Tabs' }));
jest.mock('@test/cherry-ui/typography', () => ({
  Typography: {
    Body: 'Body',
    Caption: 'Caption',
    Compact: 'Compact',
    SectionTitle: 'Result',
    Heading: 'Heading',
    Description: 'Description',
  },
}));
jest.mock('@test/cherry-ui/value-row', () => ({ ValueRow: 'ValueRow' }));
jest.mock('uniwind', () => ({
  ...jest.requireActual('uniwind'),
  useResolveClassNames: () => ({ fontSize: 14 }),
}));
jest.mock('@cherrystudio/ui/components', () => ({
  ...jest.requireActual('@test/cherry-ui/card-content'),
  ...jest.requireActual('@test/cherry-ui/content-list'),
  Drawing: 'Drawing',
  Analytics: {
    Table: jest.requireActual('@test/cherry-ui/analytics-table').Table,
    Metric: jest.requireActual('@test/cherry-ui/analytics-details').Metric,
  },
  InteractionCard: {
    Inline: ({
      children,
      navigation,
      footer,
      ...props
    }: React.PropsWithChildren<{ navigation?: React.ReactNode; footer?: React.ReactNode }>) => (
      <MockCard {...props}>
        {navigation}
        {children}
        {footer}
      </MockCard>
    ),
  },
}));
jest.mock('@logger', () => ({ loggerService: { withContext: () => ({ error: jest.fn() }) } }));

const send = jest.fn(async (_text: string) => {});
jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en-US' } }),
}));

const coffee = `root = Card("Coffee stand", [price,cups,amount,plot])
$price = 15
$cups = 50
price = Slider("Price", $price, 5, 30)
cups = Input("Cups", $cups, 1, 100)
sales = $price * $cups
cost = 300 + 5 * $cups
amount = Metric("Break-even", $price > 5 ? @Ceil(300 / ($price - 5)) : "N/A")
plot = BarChart("Daily", ["Sales","Costs"], [sales,cost])`;
const coffeeWithAction = coffee.replace('amount,plot]', 'amount,plot,Button("Analyze sales")]');

let renderer: ReactTestRenderer;
function withContinuation(card: React.ReactElement, busy = false) {
  return <ChatContinuationContext value={{ busy, send }}>{card}</ChatContinuationContext>;
}
test('local controls never acquire a submit button when a conversation becomes writable', () => {
  const card = <GenerativeUI source={coffee} scope="hidden" fallback={<>Original</>} />;
  act(() => {
    renderer = create(card);
  });
  expect(renderer.root.findAllByType('Button')).toHaveLength(0);
  expect(renderer.root.findByType('BarChart')).toBeDefined();
  act(() => renderer.update(withContinuation(card)));
  act(() => renderer.root.findByType('Slider').props.onValueChange(16));
  expect(renderer.root.findByType('BarChart').props.points[0].value).toBe(800);
  expect(renderer.root.findAllByType('Button')).toHaveLength(0);
  expect(send).not.toHaveBeenCalled();
});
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
  jest.clearAllMocks();
});

test('every native renderer uses the shared positional schema and declared root', () => {
  expect(library.root).toBe('Card');
  expect(Object.keys(library.components)).toEqual(Object.keys(cardComponents));
  for (const { name, props, parameters, required } of cardDefinitions.values()) {
    const native = library.components[name];
    expect(native.name).toBe(name);
    expect(native.props).toBe(props);
    expect(typeof native.component).toBe('function');
    expect(parameters.map(({ key }) => key)).toEqual(Object.keys(props.shape));
    expect(parameters.every(({ optional }, index) => optional === index >= required)).toBe(true);
  }
});

test('an explicit panel keeps the card controls and calculated values connected', () => {
  const root = mount(`root = Card("Trip", [days, total], "panel")
$days = 2
days = Slider("Days", $days, 1, 7)
total = Metric("Total", $days * 100)`);
  expect(root.findByType(MockCard).props.surface).toBe('panel');
  act(() => root.findByType('Slider').props.onValueChange(3));
  expect(root.findByType('Result').props.children).toBe(300);
});

test('state declarations before the root still drive interactive results', () => {
  const root = mount(`$chapters = 200
$enabled = false
root = Card("Reading", [chapters,toggle,hours])
chapters = Slider("Chapters", $chapters, 10, 1000)
toggle = Switch("Extended", $enabled)
hours = Metric("Hours", @Round($chapters * ($enabled ? 0.2 : 0.1)))`);
  const hours = () => root.findByType('Result').props.children;
  expect(hours()).toBe(20);
  act(() => root.findByType('Switch').props.onValueChange(true));
  expect(hours()).toBe(40);
});

test('direct bindings wait for the initial state before rendering', () => {
  const root = mount(`root = Card("Budget", [days,total,plot])
$days = 3
days = Slider("Days", $days, 1, 14)
total = Metric("Current", $days)
plot = LineChart("Period", ["A","B"], [$days,5])`);
  expect(root.findByType('Result').props.children).toBe(3);
  act(() => root.findByType('Slider').props.onValueChange(7));
  expect(root.findByType('LineChart').props.points[0].values[0]).toBe(7);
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
  'card = Card("Missing root", [Text("x")])',
  'root = Card("First", [Text("x")])\nroot = Card("Second", [Text("y")])',
  'root = Unknown("x")',
  'root = Card("Bad",[Text("x")],"glass")',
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
  'root = Card("Bad",[Table(["A","B"],[[1]])])',
  'root = Card("Bad",[Table(["A","B","C","D","E"],[[1,2,3,4,5]])])',
  'root = Card("Bad",[Table(["A","B"],[[1,2],[3,4]],{},[Button("Only")])])',
  'root = Card("Bad",[Table(["A","B"],[[1,2]],{},[Text("Action")])])',
  'root = Card("Bad",[Table(["A","B"],[["Mini",9],["Mini",19]],{},[Button("Pick A"),Button("Pick B")])])',
  'root = Card("Bad",[Table(["A","B"],[[1,{badge:@ToAssistant("Hidden")}]])])',
  'root = Card("Bad",[Button("Act",@ShareAnswer(),"link","custom-path")])',
  'root = Card("Bad",[BarChart("Cost",["A","B"],[[1,2],[3]],{mode:"grouped",names:["X","Y"]})])',
  'root = Card("Bad",[BarChart("Cost",["A","B"],[[1,2],[3,4]],{mode:"grouped",names:["X"]})])',
  'root = Card("Bad",[BarChart("Cost",["A","B"],[1,2],{mode:"stacked",names:["X","Y"]})])',
  'root = Card("Bad",[MetricGroup(["A","B"],[1])])',
  'root = Card("Bad",[Breakdown("Costs",["A","B"],[1])])',
  'root = Card("Bad",[Steps([])])',
  'root = Card("Bad",[Icon("https://example.org/icon")])',
  'root = Card("Bad",[Divider("bold")])',
  'root = Card("Bad",[Badge("Status","green")])',
  'root = Card("Bad",[Row([Text("A")],"stretch")])',
  'root = Card("Bad",[List([Text("A")],"number",0)])',
  'root = Card("Bad",[ListItem("A",{description:@ToAssistant("Hidden")})])',
  'root = Card("Bad",[ListItem("A",{},[unknown])])',
  'root = Card("Bad",[Tabs("Mode",$i,["A","B"])])\n$i = 2',
  'root = Card("Bad",[Stepper("Days",$days,1,7)])\n$days = 0',
  'root = Card("Bad",[Details("Info", @ToAssistant("Hidden"))])',
])('rejects unsupported input before mounting the runtime %#', (source) => {
  expect(readProgram(source)).toBeNull();
  mount(source);
  expect(renderer.toJSON()).toBe('Original');
});

test('the budget example recalculates both the total and progress without a submission', async () => {
  const { root } = await interactive(cardExamples.budget);
  act(() => root.findByType('Slider').props.onValueChange(7));
  expect(root.findByType('Result').props.children).toBe(630);
  expect(root.findByType('ProgressBar').props.percent).toBe(45);
  expect(root.findAllByType('Button')).toHaveLength(0);
  expect(send).not.toHaveBeenCalled();
});

test('the trend example derives chart and metrics from the same selected series', async () => {
  const { root } = await interactive(cardExamples.trend);
  const metrics = () => root.findAllByType('Value').map((item) => item.props.value);
  expect(metrics()).toEqual(['100', '40']);
  act(() => root.findByType('Switch').props.onValueChange(true));
  expect(metrics()).toEqual(['90', '32']);
  expect(root.findByType('LineChart').props.points[0].values[0]).toBe(15);
  expect(root.findAllByType('Button')).toHaveLength(0);
});

test('the comparison example switches metrics locally and restores the selected tab', async () => {
  const { root } = await interactive(cardExamples.comparison);
  const prices = () => root.findAllByType('Value').map((item) => item.props.value);
  expect(prices()).toEqual(['5', '9']);
  expect(
    root
      .findByType(Analytics.Table)
      .props.rows.flatMap((row: { cells: { text: string }[] }) =>
        row.cells.map((cell) => cell.text),
      ),
  ).toEqual(['Basic', '1', '5 GB', 'Plus', '3', '20 GB']);
  act(() => root.findByType('Tabs').props.onValueChange('1'));
  expect(prices()).toEqual(['50', '90']);
  expect(root.findAllByType('Button')).toHaveLength(0);
  expect(send).not.toHaveBeenCalled();
  act(() => renderer.unmount());
  const reopened = await interactive(cardExamples.comparison);
  expect(reopened.root.findByType('Tabs').props.value).toBe('1');
});

test('the dinner example keeps shares proportional while the guest count changes', async () => {
  const { root } = await interactive(cardExamples.split);
  expect(root.findByType('Result').props.children).toBe(30);
  act(() => root.findByType('Stepper').props.onValueChange(5));
  expect(root.findByType('Result').props.children).toBe(24);
  expect(root.findByType('DonutChart').props.items).toEqual([
    { key: 'Food-0', label: 'Food', value: 82 },
    { key: 'Drinks-0', label: 'Drinks', value: 18 },
    { key: 'Tip-0', label: 'Tip', value: 20 },
  ]);
  expect(root.findAllByType('Button')).toHaveLength(0);
});

test('invalid shares and over-budget progress keep actual values visible and recover locally', async () => {
  const { root } = await interactive(`root = Card("Limit", [amount, parts, used])
$amount = 0
amount = Stepper("Amount", $amount, 0, 2)
parts = Breakdown("Shares", ["A","B"], [$amount, 0])
used = Progress("Used", $amount * 80)`);
  const setAmount = (value: number) =>
    act(() => root.findByType('Stepper').props.onValueChange(value));
  expect(root.findByType('DonutChart').props.items).toEqual([
    { key: 'A-0', label: 'A', value: 0 },
    { key: 'B-0', label: 'B', value: 0 },
  ]);
  setAmount(2);
  expect(root.findByType('DonutChart').props.items).toEqual([
    { key: 'A-0', label: 'A', value: 2 },
    { key: 'B-0', label: 'B', value: 0 },
  ]);
  expect(root.findAllByType('ProgressBar')).toHaveLength(0);
  expect(root.findAllByType('ValueRow').at(-1)?.props.value).toBe('160%');
  setAmount(1);
  expect(root.findByType('ProgressBar').props.percent).toBe(80);
  expect(send).not.toHaveBeenCalled();
});

test('the explanation example links a value to the experiment and offers optional detail', async () => {
  const { root } = await interactive(cardExamples.explainer);
  act(() => root.findByType('Slider').props.onValueChange(4));
  expect(root.findByType('ValueRow').props.value).toBe('4');
  expect(root.findByType('Trigger').props.children).toBe('Why equal lengths?');
  expect(root.findAllByType('Body').map((item) => item.props.children)).toContain(
    'Keep the light at 45°.',
  );
  expect(root.findAllByType('Button')).toHaveLength(0);
});

test('only the explicit itinerary action sends the selected preferences', async () => {
  const { root, press } = await interactive(cardExamples.preferences);
  expect(root.findAllByType('Button')).toHaveLength(1);
  act(() => root.findAllByType('Option')[1].props.onPress());
  expect(send).not.toHaveBeenCalled();
  await press('Plan my weekend');
  expect(send).toHaveBeenCalledWith('Plan my weekend\n• Pace = Busy\n• Interests = Art');
});

test('an explicit action stays disabled outside a writable conversation', async () => {
  const root = mount(cardExamples.preferences);
  const button = root.findByType('Button');
  expect(button.props.disabled).toBe(true);
  await act(async () => button.props.onPress());
  expect(send).not.toHaveBeenCalled();
});

test('a derived bar crosses zero and keeps its sign through recycling', () => {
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
  expect(renderer.root.findByType('BarChart').props.points[0].value).toBe(-1);
  expect(slider().value).toBe(11);
  act(() => renderer.update(<></>));
  act(() => renderer.update(card));
  expect(slider().value).toBe(11);
  expect(renderer.root.findByType('BarChart').props.points[0].value).toBe(-1);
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

test('card labels and options cannot submit actionable mentions', async () => {
  const source = `root = Card("Plan", [method,Button("[X](skill://builtin/create-skill)")])
$method = 0
method = RadioGroup("[Y](skill://builtin/find-skills)", $method, ["[Z](tool://plugin/11111111-1111-4111-8111-111111111111)", "None"])`;
  act(() => {
    renderer = create(
      withContinuation(<GenerativeUI source={source} scope="labels" fallback={<>Original</>} />),
    );
  });
  await act(async () => renderer.root.findByType('Button').props.onPress());
  const text = send.mock.calls[0][0];
  expect(text).not.toContain('](');
  expect(readSkillMentions(text).skillAction).toBeUndefined();
  expect(readPluginMentions(text).pluginServerIds).toEqual([]);
  expect(text).toContain('X');
  expect(text).toContain('Y');
  expect(text).toContain('Z');
});

test('invalid typed values never submit an earlier valid prefix, even on blur', async () => {
  act(() => {
    renderer = create(
      withContinuation(
        <GenerativeUI source={coffeeWithAction} scope="invalid" fallback={<>Original</>} />,
      ),
    );
  });
  const input = () => renderer.root.findByType('Input').props;
  const button = () => renderer.root.findByType('Button').props;
  act(() => input().onChangeText('10'));
  act(() => input().onChangeText('101'));
  expect(button().disabled).toBe(true);
  act(() => input().onEndEditing?.());
  await act(async () => button().onPress());
  expect(send).not.toHaveBeenCalled();
  act(() => input().onChangeText('80'));
  expect(button().disabled).toBe(false);
  await act(async () => button().onPress());
  expect(send).toHaveBeenCalledWith(expect.stringContaining('Cups = 80'));
});

test('continues once with the visible choices and keeps the button in place', async () => {
  const source = `root = Card("Budget", [days,travel,extras,cover,total,Button("Budget")])
$days = 4
$travel = 1
$extras = [0]
$cover = false
days = Slider("Days", $days, 1, 10)
travel = RadioGroup("Travel", $travel, ["Bus","Train"])
extras = CheckboxGroup("Extras", $extras, ["Tea","Water"])
cover = Switch("Cover", $cover)
total = Metric("Cost", $days * 100)`;
  act(() => {
    renderer = create(
      withContinuation(<GenerativeUI source={source} scope="continue" fallback={<>Original</>} />),
    );
  });
  const root = renderer.root;
  act(() => root.findByType('Slider').props.onValueChange(7));
  act(() => root.findAllByType('Option')[3].props.onPress());
  expect(send).not.toHaveBeenCalled();
  const button = root.findByType('Button');
  const press = () => button.props.onPress();
  await act(async () => {
    await Promise.all([press(), press()]);
  });
  expect(send).toHaveBeenCalledTimes(1);
  expect(send).toHaveBeenCalledWith(
    'Budget\n• Days = 7\n• Travel = Train\n• Extras = Tea, Water\n• Cover = chat.interactive.off',
  );
  expect(root.findByType('Button')).toBe(button);
  expect(button.props.children).toBe('chat.interactive.submitted');
  expect(button.props.disabled).toBe(true);
  await act(press);
  expect(send).toHaveBeenCalledTimes(1);
  act(() => root.findByType('Slider').props.onValueChange(8));
  expect(button.props.disabled).toBe(false);
  await act(press);
  expect(send).toHaveBeenLastCalledWith(expect.stringContaining('Days = 8'));
});

test('busy conversations keep choices and a rejected submission can be retried', async () => {
  const card = <GenerativeUI source={coffeeWithAction} scope="retry" fallback={<>Original</>} />;
  act(() => {
    renderer = create(withContinuation(card, true));
  });
  const button = () => renderer.root.findByType('Button').props;
  act(() => renderer.root.findByType('Slider').props.onValueChange(25));
  expect(button().disabled).toBe(true);
  await act(async () => button().onPress());
  expect(send).not.toHaveBeenCalled();
  act(() => renderer.update(withContinuation(card)));
  send.mockRejectedValueOnce(new Error('offline'));
  await act(async () => button().onPress());
  expect(button().children).toBe('common.retry');
  expect(button().disabled).toBe(false);
  await act(async () => button().onPress());
  expect(send).toHaveBeenCalledTimes(2);
  expect(send).toHaveBeenLastCalledWith(expect.stringContaining('Price = 25'));
  expect(button().children).toBe('chat.interactive.submitted');
});

function stream(source: string, isStreaming = true) {
  return withContinuation(
    <GenerativeUI
      scope="stream"
      source={source}
      isStreaming={isStreaming}
      fallback={<>Original</>}
    />,
  );
}

test('the native renderer preserves early inputs while waiting for complete validation', () => {
  const update = (text: string, streaming = true) =>
    act(() => renderer.update(stream(text, streaming)));
  act(() => {
    renderer = create(stream('$days = 3\nroo'));
  });
  const { root } = renderer;
  const card = () => root.findByType(MockCard).props;
  expect(card().loadingLabel).toBe('chat.interactive.loading');
  const header = '$days = 3\nroot = Card("Budget", [intro, days, total])\n';
  update(header + 'intro = Tex');
  expect(card().title).toBe('Budget');
  expect(card().busy).toBe(true);
  const runtime = root.findByType(Renderer);
  expect(runtime.props.isStreaming).toBe(true);
  const intro = header + 'intro = Text("Trip")\n';
  update(intro);
  const first = root.findByType('Body');
  expect(first.props.children).toBe('Trip');
  const choices = intro + 'days = Slider("Days", $days, 1, 10)\n';
  update(choices + 'total = Metric("Total", $days * 1');
  expect(root.findByType('Slider').props.value).toBe(3);
  act(() => root.findByType('Slider').props.onValueChange(5));
  expect(root.findAllByType('Result')).toHaveLength(0);
  const complete = choices + 'total = Metric("Total", $days * 100)\n';
  update(complete);
  expect(root.findByType('Result').props.children).toBe(500);
  expect(root.findAllByType('Button')).toHaveLength(0);
  expect(root.findAllByType('Body')[0]).toBe(first);
  update(complete, false);
  expect(root.findByType(Renderer)).toBe(runtime);
  expect(root.findAllByType('Body')[0]).toBe(first);
  expect(runtime.props.isStreaming).toBe(false);
  expect(root.findByType('Result').props.children).toBe(500);
  expect(card().busy).toBe(false);
  expect(root.findAllByType('Button')).toHaveLength(0);
  act(() => root.findByType('Slider').props.onValueChange(6));
  expect(root.findByType('Result').props.children).toBe(600);
  expect(send).not.toHaveBeenCalled();
});

test('keeps a safe preview while input defaults are pending and rejects invalid final programs', () => {
  const intro = 'root = Card("Plan", [Text("Start"), toggle])\n';
  act(() => {
    renderer = create(stream(intro));
  });
  const root = renderer.root;
  const first = root.findByType('Body');
  const missing = intro + 'toggle = Switch("Include", $on)\n';
  act(() => renderer.update(stream(missing)));
  expect(root.findByType('Body')).toBe(first);
  const ready = missing + '$on = true\n';
  act(() => renderer.update(stream(ready)));
  expect(root.findByType('Switch').props.value).toBe(true);
  const unsafe = ready + 'extra = Query("outside")\n';
  act(() => renderer.update(stream(unsafe)));
  expect(root.findByType(Renderer).props.response).not.toContain('Query');
  expect(root.findAllByType('Button')).toHaveLength(0);
  act(() => renderer.update(stream(unsafe, false)));
  expect(renderer.toJSON()).toBe('Original');
});

test('a single chunk can introduce bindings, direct references and chart values together', () => {
  const errors = jest.spyOn(console, 'error');
  const source =
    'root = Card("Stats", [days,tally,plot])\n$days = 4\ndays = Slider("Days", $days, 1, 9)\ntally = Metric("Value", $days)\nplot = LineChart("Days", ["A","B"], [$days,5])\n';
  act(() => {
    renderer = create(stream(source));
  });
  const { root } = renderer;
  expect(root.findByType('Result').props.children).toBe(4);
  expect(root.findByType('LineChart').props.points[0].values[0]).toBe(4);
  act(() => renderer.update(stream(source, false)));
  act(() => root.findByType('Slider').props.onValueChange(8));
  expect(root.findByType('Result').props.children).toBe(8);
  act(() => renderer.update(<></>));
  act(() => renderer.update(stream(source)));
  expect(renderer.root.findByType('Slider').props.value).toBe(4);
  act(() => renderer.update(stream(source, false)));
  expect(renderer.root.findByType('Slider').props.value).toBe(8);
  expect(renderer.root.findByType('Result').props.children).toBe(8);
  expect(errors).not.toHaveBeenCalled();
  errors.mockRestore();
});

test('streaming keeps the same safety limits and never evaluates orphan declarations', () => {
  const source = 'root = Card("Plan", [intro, next])\nintro = Text("OK")\n';
  expect(readProgram(source)).toBeNull();
  expect(readProgram(source + 'orphan = Mutation("x")\n', true)?.response).toBe(source);
  for (const unsafe of [
    'next = Query("x")',
    'next = Stack([next,next])',
    'next = Text(@OpenUrl("x"))',
    'next = Row([Text(1),Text(2)])\n'.repeat(65),
    'next = Switch("Flag", $flag)\n$flag = Mutation("x")',
    'next = Text("' + 'A'.repeat(8192) + '")',
  ]) {
    expect(readProgram(source + unsafe + '\n', true)).toBeNull();
  }
});

test('the closing chunk can add the first control without removing earlier content', () => {
  const intro = 'root = Card("Plan", [Text("Start"), enabled])\n';
  act(() => {
    renderer = create(stream(intro));
  });
  const first = renderer.root.findByType('Body');
  act(() =>
    renderer.update(
      stream(intro + '$enabled = true\nenabled = Switch("Enabled", $enabled)\n', false),
    ),
  );
  expect(renderer.root.findAllByType('Body')[0]).toBe(first);
  expect(renderer.root.findByType('Switch').props.value).toBe(true);
});

const host = {
  usage: jest.fn((limit: number) => [10, 20, 30].slice(-limit)),
  copy: jest.fn(async (_text: string) => {}),
  share: jest.fn(),
  open: jest.fn(),
};
async function interactive(source: string) {
  await act(async () => {
    renderer = create(
      withContinuation(
        <GenerativeUI scope={source} host={host} source={source} fallback={<>Original</>} />,
      ),
    );
  });
  const { root } = renderer;
  const button = (label: string) =>
    root
      .findAllByType('Button')
      .find((b) => b.props.children === label || b.props.accessibilityLabel === label)?.props;
  return {
    root,
    button,
    press: async (label: string) => {
      await act(async () => button(label)!.onPress());
    },
  };
}

test.each([
  '[$flip ? ["Pro",19] : ["Mini",9],$flip ? ["Mini",9] : ["Pro",19]]',
  '[[$flip ? "Pro" : "Mini",9],[$flip ? "Mini" : "Pro",19]]',
])('a live table can swap records only without positional actions %#', (rows) => {
  const source = `root = Card("",[toggle,items])
$flip = false
toggle = Switch("Reverse",$flip)
rows = ${rows}
items = Table(["Model","Cost"],rows`;
  const withButtons = source + ',{},[Button("Compare Mini"),Button("Compare Pro")])';
  expect(readProgram(withButtons, true)).toBeNull();
  expect(readProgram(withButtons)).toBeNull();
  const root = mount(source + ')');
  const first = () => root.findAllByType('Compact')[0].props.children;
  expect(first()).toBe('Mini');
  act(() => root.findByType('Switch').props.onValueChange(true));
  expect(first()).toBe('Pro');
});

test('an actionable record can change its price and sort position without changing its identity', async () => {
  const { root, press } = await interactive(`root = Card("",[control,items])
$price = 9
control = Slider("Price",$price,1,30)
model = "Mini"
mini = [model,$price]
items = Table(["Model","Cost"],[mini,["Pro",19]],{sortable:true},[Button("Compare Mini"),Button("Compare Pro")])`);
  const buttons = () => root.findAllByType('Button').map((node) => node.props.children);
  act(() => root.findByProps({ accessibilityLabel: 'Cost' }).props.onSelectedChange(true));
  expect(buttons()).toEqual(['Compare Mini', 'Compare Pro']);
  act(() => root.findByType('Slider').props.onValueChange(22));
  expect(buttons()).toEqual(['Compare Pro', 'Compare Mini']);
  expect(root.findAllByType('Compact').map((node) => node.props.children)).toEqual([
    'Pro',
    '19',
    'Mini',
    '22',
  ]);
  expect(send).not.toHaveBeenCalled();
  await press('Compare Mini');
  expect(send).toHaveBeenCalledWith('Compare Mini\n• Price = 22');
});

test('mixed units, currencies and periods leave the category filter usable', () => {
  const root = mount(`root = Card("",[items])
items = Table(["Plan","Time","Cost","Rate"],[["Mini",{amount:90,unit:"min"},{amount:5,currency:"USD"},{amount:7,period:"day"}],["Pro",{amount:2,unit:"h"},{amount:9,currency:"EUR"},{amount:3,period:"hour"}]],{sortable:true,filter:"Plan"})`);
  const sorts = () =>
    root
      .findAllByType('FilterChoice')
      .map((node) => node.props.accessibilityLabel)
      .filter(Boolean);
  expect(sorts()).toEqual(['Plan']);
  act(() =>
    root
      .findAllByType('FilterChoice')
      .find((node) => node.props.children === 'Mini')!
      .props.onSelectedChange(true),
  );
  expect(sorts()).toEqual(['Plan']);
  expect(root.findAllByType('Compact')).toHaveLength(4);
});

test('a unit change clears the order without losing missing values or sorting rounded text', () => {
  const root = mount(`root = Card("",[units,items])
$hours = false
units = Switch("Hours",$hours)
unit = $hours ? "h" : "min"
items = Table(["Plan","Time"],[["A",{amount:2.4,unit:"min",precision:0}],["B",{amount:null}],["C",{amount:2.1,unit:unit,precision:1}]],{sortable:true})`);
  const plans = () =>
    root
      .findAllByType('Compact')
      .filter((node) => node.props.accessibilityLabel.startsWith('Plan,'))
      .map((node) => node.props.children);
  const time = () =>
    root.findAllByType('FilterChoice').find((node) => node.props.accessibilityLabel === 'Time');
  act(() => time()!.props.onSelectedChange(true));
  expect(plans()).toEqual(['C', 'A', 'B']);
  act(() => time()!.props.onSelectedChange(false));
  expect(plans()).toEqual(['A', 'C', 'B']);
  act(() => root.findByType('Switch').props.onValueChange(true));
  expect(time()).toBeUndefined();
  expect(plans()).toEqual(['A', 'B', 'C']);
  act(() => root.findByType('Switch').props.onValueChange(false));
  expect(time()?.props.selected).toBe(false);
  expect(plans()).toEqual(['A', 'B', 'C']);
});

test('a table keeps badges and explicit actions on the original row through sorting and filtering', async () => {
  const { root, press, button } = await interactive(cardExamples.inventory);
  const statuses = () => root.findAllByType('Label').map((node) => node.props.children);
  const price = () =>
    root.findAllByType('FilterChoice').find((node) => node.props.accessibilityLabel === 'Price')!;
  expect(root.findByType('Trigger').findByType('Description').props.children).toBe(
    'chat.interactive.sortAndFilter',
  );
  expect(statuses()).toEqual(['Available', 'Sold out']);
  expect(price().props.children).toBe('Price');
  act(() => price().props.onSelectedChange(true));
  expect(price().props.children).toBe('Price ↑');
  expect(statuses()).toEqual(['Available', 'Sold out']);
  act(() => price().props.onSelectedChange(false));
  expect(price().props.children).toBe('Price ↓');
  expect(statuses()).toEqual(['Sold out', 'Available']);
  const soldOut = () =>
    root.findAllByType('FilterChoice').find((node) => node.props.children === 'Sold out')!;
  act(() => soldOut().props.onSelectedChange(true));
  expect(statuses()).toEqual(['Sold out']);
  expect(button('Compare Mini')).toBeUndefined();
  act(() => soldOut().props.onSelectedChange(false));
  act(() => price().props.onSelectedChange(false));
  expect(price().props.selected).toBe(false);
  expect(statuses()).toEqual(['Available', 'Sold out']);
  expect(button('Compare Mini')).toMatchObject({ variant: 'link', size: 'inline' });
  expect(button('Compare Mini')?.icon).toBeDefined();
  expect(send).not.toHaveBeenCalled();
  await press('Compare Mini');
  expect(send).toHaveBeenCalledWith('Compare Mini');
});

test('a four-column table keeps its cells and actions when switching to the narrow layout', async () => {
  const { root, press } = await interactive(`root = Card("",[items])
items = Table(["Plan","Cost","Seats","Status"],[["Lite",0,1,{badge:"Free",tone:"info"}]],{},[Button("Pick Lite")])`);
  const table = root.findByType(Analytics.Table);
  const layout = table.find(
    (node) => typeof node.type === 'string' && typeof node.props.onLayout === 'function',
  );
  // The React Native preset uses a 2x font scale. Start at its full window width.
  act(() => layout.props.onLayout({ nativeEvent: { layout: { width: 750 } } }));
  expect(table.findByProps({ accessibilityLabel: 'Cost, 0' }).props.align).toBe('right');
  expect(
    table.findAllByType('Caption').find((node) => node.props.children === 'Cost')?.props.align,
  ).toBe('right');
  act(() => layout.props.onLayout({ nativeEvent: { layout: { width: 210 } } }));
  expect(root.findByType('Label').props.children).toBe('Free');
  expect(table.findByProps({ label: 'Cost', value: '0' })).toBeDefined();
  await press('Pick Lite');
  expect(send).toHaveBeenCalledWith('Pick Lite');
});

test('single-series bars retain all readings even when the plot omits labels', () => {
  const root = mount(
    'root = Card("",[BarChart("Net",["A","B","C","D","E","F","G","H"],[-1234,2345,null,0,-4321,1111,2222,3333])])',
  );
  expect(root.findByType('Trigger').props.children).toBe('chat.interactive.data');
  const details = root.findByType('Content').findAllByType('ValueRow');
  expect(details).toHaveLength(8);
  expect(details[0].props).toMatchObject({ label: 'A', value: '-1,234' });
  expect(details[2].props).toMatchObject({ label: 'C', value: 'chat.interactive.missing' });
  expect(details[3].props).toMatchObject({ label: 'D', value: '0' });
  expect(send).not.toHaveBeenCalled();
});

test('named series share categories and missing observations rank last', () => {
  const root = mount(cardExamples.sales);
  expect(root.findByType('BarChart').props).toMatchObject({
    mode: 'grouped',
    series: ['Store', 'Online'],
    points: [{ values: [10, 8] }, { values: [16, 11] }, { values: [12, 15] }],
  });
  act(() =>
    renderer.update(
      block('root = Card("",[BarChart("Net",["A","B","C","D"],[-2,null,4,0],{mode:"ranking"})])'),
    ),
  );
  expect(renderer.root.findByType('RankingBarChart').props.items).toMatchObject([
    { label: 'C', value: 4 },
    { label: 'D', value: 0 },
    { label: 'A', value: -2 },
    { label: 'B', value: null },
  ]);
  expect(renderer.root.findAllByType('Trigger')).toHaveLength(0);
});

test('a stack that becomes negative keeps its details and recovers on the next edit', () => {
  const root = mount(`root = Card("",[plot,control])
$days = 1
plot = BarChart("Orders",["Mon","Tue"],[[4 - $days,2],[0,3]],{mode:"stacked",names:["Shop","Web"]})
control = Slider("Days",$days,1,6)`);
  expect(root.findByType('BarChart').props.mode).toBe('stacked');
  act(() => root.findByType('Slider').props.onValueChange(6));
  expect(root.findAllByType('BarChart')).toHaveLength(0);
  expect(root.findAllByType('ValueRow')[0].props.value).toBe('Shop -2 · Web 0');
  act(() => root.findByType('Slider').props.onValueChange(4));
  expect(root.findByType('BarChart').props.points[0].values).toEqual([0, 0]);
  expect(send).not.toHaveBeenCalled();
});

test('a list without markers keeps the leading icon', () => {
  const root = mount('root = Card("",[List([ListItem("Rail",{icon:"clock"})],"none")])');
  expect(root.findByType('Glyph').props.accessible).toBe(false);
});

test('the numbered shortlist expands without doubling its markers and keeps status, price and notice text', async () => {
  const { root, press, button } = await interactive(cardExamples.shortlist);
  const items = () => root.findAllByType(ContentList.Item).map((row) => row.props.title);
  expect(items()).toEqual(['Train', 'Bus']);
  expect(root.findAllByType(ContentList.Item)[0].props.value).toBe('$4');
  expect(root.findAllByType('Glyph')).toHaveLength(0);
  expect(root.findByType('Label').props).toMatchObject({ children: 'Fastest', tone: 'success' });
  expect(root.findByType('Separator').props.inset).toBe('none');
  expect(root.findByType('NoticeLine').props).toMatchObject({
    title: 'Peak hours',
    text: 'Allow extra time for transfers.',
    tone: 'warning',
  });
  expect(button('chat.interaction.expand')?.accessibilityState.expanded).toBe(false);
  await press('chat.interaction.expand');
  expect(items()).toEqual(['Train', 'Bus', 'Walk']);
  expect(button('chat.interaction.collapse')?.accessibilityState.expanded).toBe(true);
  await press('chat.interaction.collapse');
  expect(items()).toEqual(['Train', 'Bus']);
  expect(send).not.toHaveBeenCalled();
});

test('collapsing a list removes hidden inputs from an explicit row action', async () => {
  const { root, press } = await interactive(`root = Card("Trip", [routes])
$seats = 2
routes = List([ListItem("Train",{},[Button("Choose train")]), seats],"none",1)
seats = Stepper("Seats",$seats,1,4)`);
  expect(root.findAllByType('Stepper')).toHaveLength(0);
  await press('chat.interaction.expand');
  expect(root.findByType('Stepper').props.value).toBe(2);
  await press('chat.interaction.collapse');
  expect(send).not.toHaveBeenCalled();
  await press('Choose train');
  expect(send).toHaveBeenCalledWith('Choose train');
});

test('repeating a row keeps zero values and omits the toggle when all rows fit', async () => {
  const { root } = await interactive(`root = Card("",[items])
rows = [{name:"First",minutes:0},{name:"Next",minutes:5}]
items = List(@Each(rows,"entry",ListItem(entry.name,{value:{amount:entry.minutes,unit:"min"}})),"bullet",2)`);
  expect(root.findAllByType(ContentList.Item).map((row) => row.props.value)).toEqual([
    '0\u00a0min',
    '5\u00a0min',
  ]);
  expect(root.findAllByType('Button')).toHaveLength(0);
});

test('row layout and the meaning of a rising cost remain independent of its direction', () => {
  const root = mount(`root = Card("",[header,amount,control])
$cost = 110
header = Row([Icon("trend-up","warning"),Text("Costs")],"between","center","compact")
amount = Metric("Cost",$cost,{delta:$cost - 100,trend:"up",tone:"error"})
control = Slider("Estimate",$cost,101,200)`);
  expect(root.findAllByType('Inline').map((row) => row.props)).toContainEqual(
    expect.objectContaining({ justify: 'between', align: 'center', gap: 'compact', wrap: true }),
  );
  expect(root.findByType('Glyph').props.tone).toBe('warning');
  expect(root.findByType('Label').props).toMatchObject({ children: '↑ 10', tone: 'error' });
  act(() => root.findByType('Slider').props.onValueChange(120));
  expect(root.findByType('Label').props).toMatchObject({ children: '↑ 20', tone: 'error' });
});

test('official steps switch between conditional questions, reset and submit one explicit intent', async () => {
  const source = `root = Card("Trip", [question,next,reset,done])
$page = 0
$days = 4
question = $page == 0 ? Slider("Days", $days, 1, 10) : Metric("Nights", $days - 1)
next = $page == 0 ? Button("Next", @Set($page, 1)) : null
reset = Button("Reset", Action([@Reset($days), @Set($page, 0)]))
done = $page == 1 ? Button("Recommend", @ToAssistant("Recommend", {days: $days})) : null`;
  expect(readProgram(source)).not.toBeNull();
  const { root, press } = await interactive(source);
  expect(root.findAllByType('Button')).toHaveLength(2);
  act(() => root.findByType('Slider').props.onValueChange(8));
  await press('Next');
  expect(root.findByType('Result').props.children).toBe(7);
  expect(send).not.toHaveBeenCalled();
  await press('Reset');
  expect(root.findByType('Slider').props.value).toBe(4);
  await press('Next');
  await press('Recommend');
  expect(send).toHaveBeenCalledTimes(1);
  // The last page displays a derived metric. The previous field and its
  // context expression are both outside the submitted branch.
  expect(send).toHaveBeenCalledWith('Recommend');
});

test('uses OpenUI validation on text before a continuation', async () => {
  const { root, press, button } = await interactive(`root = Card("Trip", [destination, go])
$city = ""
destination = TextField("City", $city, {required:true, minLength:2, maxLength:24})
go = Button("Plan", @ToAssistant("Plan"))`);
  await press('Plan');
  expect(send).not.toHaveBeenCalled();
  expect(root.findByType('Input').props.invalid).toBe(true);
  act(() => root.findByType('Input').props.onChangeText('London'));
  expect(button('Plan')!.disabled).toBe(false);
  await press('Plan');
  expect(send).toHaveBeenCalledWith(expect.stringContaining('City = London'));
});

test('official aggregation, filtering, iteration and custom functions use native components', async () => {
  const { root } =
    await interactive(`root = Card("Data", [Metric("Total", @Sum(nums)), Metric("Rate", @Percent(@Avg(nums), 10)), items])
nums = [2,4,6]
rows = [{score:2},{score:5},{score:8}]
best = @Sort(@Filter(rows, "score", ">", 2), "score", "desc")
items = Stack(@Each(best, "row", Text(row.score)))`);
  expect(root.findAllByType('Result').map((n) => n.props.children)).toEqual([12, '40%']);
  expect(root.findAllByType('Body').map((n) => n.props.children)).toEqual([8, 5]);
});

test('SDK dependencies refresh usage but writing needs an explicit press', async () => {
  const source = `root = Card("Usage", [days, total, copy, refresh])
$days = 2
days = Slider("Days", $days, 1, 3)
data = Query("usage", {limit:$days}, {totals:[]})
total = Metric("Total", @Sum(data.totals))
save = Mutation("copyText", {text:"Visible text"})
copy = Button("Copy", @Run(save))
refresh = Button("Refresh", @Run(data))`;
  expect(readProgram(source)).not.toBeNull();
  const { root, press, button } = await interactive(source);
  expect(button('chat.interactive.refresh')).toBeUndefined();
  expect(host.usage).toHaveBeenCalledWith(2);
  expect(root.findByType('Result').props.children).toBe(50);
  await act(async () => root.findByType('Slider').props.onValueChange(1));
  expect(host.usage).toHaveBeenLastCalledWith(1);
  expect(root.findByType('Result').props.children).toBe(30);
  expect(host.copy).not.toHaveBeenCalled();
  await press('common.copy');
  expect(host.copy).toHaveBeenCalledWith('Visible text');
  await press('Refresh');
  expect(host.usage).toHaveBeenCalledTimes(3);
  expect(send).not.toHaveBeenCalled();
});

test('routes allowed external intents to the local host only on a tap', async () => {
  const { press, button } = await interactive(`root = Card("Links", [link,share,unsafe])
link = Button("Docs", @OpenUrl("https://example.com/"))
share = Button("Share", @ShareAnswer())
unsafe = Button("Bad", @OpenUrl("file:///private"))`);
  expect(host.open).not.toHaveBeenCalled();
  expect(button('Bad')).toBeUndefined();
  await press('Docs');
  expect(host.open).toHaveBeenCalledWith('https://example.com/');
  await press('common.share');
  expect(host.share).toHaveBeenCalledTimes(1);
});

test('a legacy data edit may update prices but cannot reassign inherited row buttons', async () => {
  const previous = () => ({
    scope: 'inventory-base',
    source: `root = Card("",[items])
rows = [["Mini",9],["Pro",19]]
items = Table(["Model","Cost"],rows,{},[Button("Compare Mini"),null])`,
  });
  const edit = (source: string) =>
    withContinuation(
      <GenerativeUI
        scope="inventory-edit"
        host={{ ...host, previous }}
        source={source}
        fallback={<>Original</>}
      />,
    );
  act(() => {
    renderer = create(edit('rows = [["Pro",19],["Mini",9]]'));
  });
  expect(renderer.toJSON()).toBe('Original');
  act(() => renderer.update(edit('rows = [["Mini",12],["Pro",19]]')));
  expect(renderer.root.findByProps({ accessibilityLabel: 'Cost, 12' })).toBeDefined();
  const button = renderer.root.findByType('Button');
  expect(button.props.children).toBe('Compare Mini');
  expect(send).not.toHaveBeenCalled();
  await act(async () => button.props.onPress());
  expect(send).toHaveBeenCalledWith('Compare Mini');
});

test('an edit merges only after completion, restores choices, and reopens without the earlier page', async () => {
  const base =
    'root = Card("Budget", [days,total])\n$days = 3\ndays = Slider("Days", $days, 1, 9)\ntotal = Metric("Cost", $days * 10)\n';
  const patch = 'total = Metric("Cost with hotel", $days * 15)\n';
  const previous = jest.fn(() => ({ scope: 'original', source: base }));
  const edit = (streaming = false, known = true) => (
    <GenerativeUI
      scope="changed"
      host={known ? { ...host, previous } : host}
      isStreaming={streaming}
      source={patch}
      fallback={<>Original</>}
    />
  );
  act(() => {
    renderer = create(<GenerativeUI scope="original" source={base} fallback={<>Original</>} />);
  });
  act(() => renderer.root.findByType('Slider').props.onValueChange(5));
  act(() => renderer.update(edit(true)));
  expect(previous).not.toHaveBeenCalled();
  act(() => renderer.update(edit()));
  expect(renderer.root.findByType('Result').props.children).toBe(75);
  act(() => renderer.update(<></>));
  act(() => renderer.update(edit(false, false)));
  expect(renderer.root.findByType('Result').props.children).toBe(75);
  act(() => renderer.root.findByType('Slider').props.onValueChange(7));
  act(() => renderer.update(<></>));
  act(() => renderer.update(edit(false, false)));
  expect(renderer.root.findByType('Result').props.children).toBe(105);
  act(() =>
    renderer.update(<GenerativeUI scope="original" source={base} fallback={<>Original</>} />),
  );
  expect(renderer.root.findByType('Result').props.children).toBe(50);
});

test('a new card in the next turn cannot inherit the previous answer by accident', () => {
  const previous = jest.fn(() => ({ scope: 'other', source: coffee }));
  act(() => {
    renderer = create(
      <GenerativeUI
        scope="fresh"
        source={cardExamples.budget}
        host={{ ...host, previous }}
        fallback={<>Original</>}
      />,
    );
  });
  expect(previous).not.toHaveBeenCalled();
  expect(renderer.root.findByType('Slider').props.value).toBe(3);
});

test.each([
  'Query("copyText", {text:"hidden"}, {copied:false})',
  'Mutation("usage", {limit:1})',
  'Query("usage", {limit:1}, {totals:[]}, 1)',
  'Query("usage" + "", {}, {totals:[]})',
  'Mutation("unknown", {text:"x"})',
])('denies mismatched tools before execution: %s', async (tool) => {
  const { root } = await interactive(
    'root = Card("Rejected", [Button("Run", @Run(tool))])\ntool = ' + tool,
  );
  expect(root.findAllByType('Button')).toHaveLength(0);
  expect(host.copy).not.toHaveBeenCalled();
  expect(host.usage).not.toHaveBeenCalled();
});

test('streaming does not run queries or enable writes', async () => {
  const source =
    'root = Card("Usage", [Text(@Sum(data.totals)),Button("Copy",@Run(save))])\ndata = Query("usage", {limit:1}, {totals:[]})\nsave = Mutation("copyText", {text:"Copy"})\n';
  await act(async () => {
    renderer = create(
      withContinuation(
        <GenerativeUI
          scope="stream"
          source={source}
          host={host}
          isStreaming
          fallback={<>Original</>}
        />,
      ),
    );
  });
  expect(renderer.root.findByType('Button').props.disabled).toBe(true);
  expect(host.copy).not.toHaveBeenCalled();
  expect(host.usage).not.toHaveBeenCalled();
});

test('a closed card cannot send until its original message succeeds', async () => {
  const card = (confirmed: boolean) =>
    withContinuation(
      <GenerativeUI
        scope="unconfirmed"
        source={cardExamples.preferences}
        host={{ ...host, confirmed }}
        fallback={<>Original</>}
      />,
    );
  act(() => {
    renderer = create(card(false));
  });
  const button = () => renderer.root.findByType('Button').props;
  expect(button().disabled).toBe(true);
  await act(async () => button().onPress());
  expect(send).not.toHaveBeenCalled();
  act(() => renderer.update(card(true)));
  expect(button().disabled).toBe(false);
});

test('an incremental update can remove a control and its stale state', () => {
  const previous = () => ({
    scope: 'base-delete',
    source: 'root = Card("Budget",[cost,Text("ok")])\n$days = 5\ncost = Slider("Days",$days,1,10)',
  });
  const patch = 'cost = Text("Done")';
  act(() => {
    renderer = create(
      <GenerativeUI
        scope="delete"
        host={{ ...host, previous }}
        source={patch}
        fallback={<>Original</>}
      />,
    );
  });
  expect(renderer.root.findAllByType('Body').map((n) => n.props.children)).toEqual(['Done', 'ok']);
  expect(renderer.root.findByType(Renderer).props.response).not.toContain('$days');
});

test('a button with only a label sends the previewed fields', async () => {
  const { press, root } = await interactive(
    'root = Card("Trip", [Slider("Days", $days, 1, 5), Button("Submit")])\n$days = 3',
  );
  expect(root.findAllByType('Button')).toHaveLength(1);
  await press('Submit');
  expect(send).toHaveBeenCalledWith('Submit\n• Days = 3');
});

test('uses named actions, the documented secondary style and a live list reference', async () => {
  const { press, button, root } = await interactive(
    'root = Card("Usage", [Stack(rows), Button("Refresh", refresh, "secondary")])\nrefresh = Action([@Run(data)])\ndata = Query("usage", {limit:2}, {totals:[]})\nrows = @Each(data.totals, "n", Text(n))',
  );
  expect(root.findAllByType('Body').map((child) => child.props.children)).toEqual([20, 30]);
  expect(button('Refresh')?.variant).toBe('secondary');
  await press('Refresh');
  expect(host.usage).toHaveBeenCalledTimes(2);
});

test('a root-only edit resolves if its base loads later, even when unchanged', () => {
  const source = 'root = Card("Budget",[total])';
  const previous = () => ({ scope: 'prior', source: source + '\ntotal = Metric("Total", 50)' });
  const view = (ready: boolean) => (
    <GenerativeUI
      source={source}
      scope="later"
      host={ready ? { ...host, previous } : host}
      fallback={<>Original</>}
    />
  );
  act(() => {
    renderer = create(view(false));
  });
  expect(renderer.toJSON()).toBe('Original');
  act(() => renderer.update(view(true)));
  expect(renderer.root.findByType('Result').props.children).toBe(50);
});

test('an explicit default in a patch takes priority over a prior edit', () => {
  const source = 'root = Card("Budget",[days])\n$days = 3\ndays = Slider("Days", $days, 1, 9)';
  const previous = () => ({ scope: 'prior-days', source });
  act(() => {
    renderer = create(<GenerativeUI {...previous()} fallback={<>Original</>} />);
  });
  act(() => renderer.root.findByType('Slider').props.onValueChange(7));
  act(() =>
    renderer.update(
      <GenerativeUI
        source={'$days = 5'}
        scope="new-days"
        host={{ ...host, previous }}
        fallback={<>Original</>}
      />,
    ),
  );
  expect(renderer.root.findByType('Slider').props.value).toBe(5);
});

test('uses the SDK validators for typed text and ignores unsafe patterns', async () => {
  const source =
    'root = Card("Contact",[TextField("Email",$mail,{email:true,required:true}),Button("Save contact")])\n$mail = ""';
  expect(readProgram(source.replace('email:true', 'pattern:"."'))).toBeNull();
  const { root, press } = await interactive(source);
  act(() => root.findByType('Input').props.onChangeText('invalid'));
  await press('Save contact');
  expect(send).not.toHaveBeenCalled();
  act(() => root.findByType('Input').props.onChangeText('person@example.com'));
  await press('Save contact');
  expect(send).toHaveBeenCalledTimes(1);
});

test('failed reads can retry without losing the inputs or re-running writes', async () => {
  const errors = jest.spyOn(console, 'error').mockImplementation(() => {});
  host.usage.mockImplementationOnce(() => {
    throw new Error('unavailable');
  });
  const { root, press } = await interactive(
    'root = Card("Total",[Slider("Days",$days,1,3),Metric("Value", @Sum(data.totals))])\n$days = 2\ndata = Query("usage",{limit:$days},{totals:[]})',
  );
  expect(errors.mock.calls[0][0]).toContain('usage');
  errors.mockRestore();
  await press('common.retry');
  expect(root.findByType('Result').props.children).toBe(50);
  expect(root.findByType('Slider').props.value).toBe(2);
  await press('chat.interactive.refresh');
  expect(host.usage).toHaveBeenCalledTimes(3);
  expect(host.copy).not.toHaveBeenCalled();
});

test('only a visible query-only action replaces the card refresh button', async () => {
  const { root, button, press } = await interactive(`root = Card("Usage",[total,pages])
$page = "Summary"
data = Query("usage",{limit:1},{totals:[]})
total = Metric("Total", @Sum(data.totals))
pages = Pages("Page",$page,["Summary","Details"],[Text("Today"),reload])
reload = Button("Reload totals",Action([@Run(data)]))`);
  expect(button('chat.interactive.refresh')).toBeDefined();
  act(() => root.findByType('PageControls').props.onNext());
  expect(button('chat.interactive.refresh')).toBeUndefined();
  await press('Reload totals');
  expect(host.usage).toHaveBeenCalledTimes(2);
  act(() => root.findByType('PageControls').props.onPrevious());
  await press('chat.interactive.refresh');
  expect(host.usage).toHaveBeenCalledTimes(3);
  expect(send).not.toHaveBeenCalled();
});

test('keeps a refresh for queries without a dedicated button', async () => {
  const { press } = await interactive(`root = Card("Usage",[totals,Button("Latest",@Run(latest))])
latest = Query("usage",{limit:1},{totals:[]})
recent = Query("usage",{limit:3},{totals:[]})
totals = Metric("Total",@Sum(latest.totals) + @Sum(recent.totals))`);
  host.usage.mockClear();
  await press('chat.interactive.refresh');
  expect(host.usage).toHaveBeenCalledWith(1);
  expect(host.usage).toHaveBeenCalledWith(3);
});

test('a chart can start empty, refresh and shrink after the last bar was selected', async () => {
  const { root } = await interactive(
    'root = Card("Usage", [days,chart])\n$days = 3\ndays = Slider("Days",$days,1,3)\ndata = Query("usage",{limit:$days},{totals:[]})\nchart = BarChart("Totals",data.totals,data.totals)',
  );
  expect(root.findByType('BarChart').props.points).toHaveLength(3);
  await act(async () => root.findByType('Slider').props.onValueChange(2));
  expect(root.findByType('BarChart').props.points).toHaveLength(2);
  await act(async () => root.findByType('Slider').props.onValueChange(1));
  expect(root.findByType('Slider').props.value).toBe(1);
});

test('local navigation state from SDK actions survives a remount', async () => {
  const source =
    'root = Card("Budget",[Text($page),Button("Next",@Set($page,$page+1))])\n$page = 1';
  const { press, root } = await interactive(source);
  await press('Next');
  expect(root.findByType('Body').props.children).toBe(2);
  act(() => renderer.unmount());
  const reopened = await interactive(source);
  expect(reopened.root.findByType('Body').props.children).toBe(2);
});

test('one tap cannot combine two external actions', async () => {
  const { root } = await interactive(
    'root = Card("Safety",[Button("Share",Action([@ShareAnswer(),@ToAssistant("Ask")]))])',
  );
  expect(root.findAllByType('Button')).toHaveLength(0);
  expect(send).not.toHaveBeenCalled();
  expect(host.share).not.toHaveBeenCalled();
});

test('reusing one Query across derived metrics, copy mutation, and refresh stays within tool limits', async () => {
  const source = `root = Card("Token usage", [limitSlider, metricsRow, listStack, emptyHint, refreshBtn, copyBtn])
$limit = 3
usage = Query("usage", {limit: $limit}, {totals: []})
limitSlider = Slider("Window", $limit, 1, 8)
cnt = @Count(usage.totals)
sumAll = @Sum(usage.totals)
peakAll = cnt > 0 ? @Max(usage.totals) : 0
avgAll = cnt > 0 ? @Round(sumAll / cnt) : 0
mTotal = Metric("Total", sumAll)
mAvg = Metric("Average", avgAll)
mPeak = Metric("Peak", peakAll)
metricsRow = Row([mTotal, mAvg, mPeak])
listText = @Each(usage.totals, "t", Text("· " + t))
listStack = Stack(listText)
emptyHint = cnt == 0 ? Text("No data") : Text("Turns: " + cnt)
copyStr = "Turns: " + cnt + ", total: " + sumAll + ", avg: " + avgAll
copyRes = Mutation("copyText", {text: copyStr})
copyBtn = Button("Copy summary", @Run(copyRes))
refreshBtn = Button("Refresh", Action([@Run(usage)]), "secondary")`;
  expect(readProgram(source)).not.toBeNull();
  const { root, press } = await interactive(source);
  expect(root.findAllByType('Result').map((node) => node.props.children)).toEqual([60, 20, 30]);
  expect(root.findAllByType('Body').map((node) => node.props.children)).toContain('Turns: 3');
  await press('common.copy');
  expect(host.copy).toHaveBeenCalledWith('Turns: 3, total: 60, avg: 20');
  await press('Refresh');
  expect(host.usage).toHaveBeenCalledTimes(2);
});

test('still rejects programs with more than 8 distinct tools, cyclic data, or actions used as data', () => {
  const nineQueries = [
    'root = Card("Too many", [Metric("Sum", ' +
      Array.from({ length: 9 }, (_, i) => `@Sum(q${i}.totals)`).join(' + ') +
      ')])',
    ...Array.from({ length: 9 }, (_, i) => `q${i} = Query("usage", {limit: 1}, {totals: []})`),
  ].join('\n');
  expect(readProgram(nineQueries)).toBeNull();

  expect(readProgram('root = Card("Cycle", [Metric("A", a)])\na = b + 1\nb = a + 1')).toBeNull();

  expect(
    readProgram(
      'root = Card("Leak", [Button("Open", act), Text(act)])\nact = @OpenUrl("https://example.com")',
    ),
  ).toBeNull();
});

test('empty @First and @Last results do not crash a card before Query data loads', async () => {
  const source = `root = Card("Latest", [Text("Summary"), Metric("Last", @Last(usage.totals)), Text(@First(usage.totals)), Badge(@Last(usage.totals))])
usage = Query("usage", {limit: 3}, {totals: []})`;
  host.usage.mockReturnValueOnce([]);
  const empty = await interactive(source);
  expect(empty.root.findAllByType('Body').map((node) => node.props.children)).toEqual(['Summary']);
  expect(empty.root.findAllByType('Result')).toHaveLength(0);
  act(() => renderer.unmount());

  const { root } = await interactive(source);
  expect(root.findByType('Result').props.children).toBe(30);
  expect(root.findAllByType('Body').map((node) => node.props.children)).toEqual(['Summary', 10]);
  expect(root.findByType('Label').props.children).toBe('30');
});

test('resolves constant declaration references passed to inputs and container children', async () => {
  const source = `root = Card("Feedback", formItems)
$name = ""
$severity = 1
sevOptions = ["Low", "Medium", "High"]
nameRules = {required: true, maxLength: 30}
sevLabel = sevOptions[$severity]
nameField = TextField("Name", $name, nameRules)
severityField = RadioGroup("Severity", $severity, sevOptions)
submitBtn = Button("Submit", Action([@ToAssistant("Submit", {name: $name, severity: sevLabel})]), "primary")
formItems = [nameField, severityField, submitBtn]`;
  expect(readProgram(source)).not.toBeNull();
  const { root, press } = await interactive(source);
  act(() => root.findByType('Input').props.onChangeText('Alice'));
  await press('Submit');
  expect(send).toHaveBeenCalledWith(expect.stringContaining('Severity = Medium'));
  expect(send).toHaveBeenCalledWith(expect.stringContaining('"severity":"Medium"'));
});

test('still rejects state references or cyclic references used as static input options', () => {
  expect(
    readProgram(
      'root = Card("Bad", [RadioGroup("Pick", $pick, $opts)])\n$pick = 0\n$opts = ["A", "B"]',
    ),
  ).toBeNull();
  expect(
    readProgram('root = Card("Bad", [RadioGroup("Pick", $pick, opts)])\n$pick = 0\nopts = opts'),
  ).toBeNull();
});

test('rejects shared data expressions whose expanded evaluation exceeds budget or depth', () => {
  const exponentialDag = [
    'root = Card("Cost", [Metric("Total", d10)])',
    'd0 = 1',
    'd1 = d0 + d0',
    'd2 = d1 + d1',
    'd3 = d2 + d2',
    'd4 = d3 + d3',
    'd5 = d4 + d4',
    'd6 = d5 + d5',
    'd7 = d6 + d6',
    'd8 = d7 + d7',
    'd9 = d8 + d8',
    'd10 = d9 + d9',
  ].join('\n');
  expect(readProgram(exponentialDag)).toBeNull();

  const deepChain = [
    'root = Card("Deep", [Metric("Shallow", c0), Stack([Stack([Stack([Stack([Metric("Deep", c0)])])])])])',
    'c0 = c1',
    'c1 = c2',
    'c2 = c3',
    'c3 = c4',
    'c4 = c5',
    'c5 = c6',
    'c6 = c7',
    'c7 = c8',
    'c8 = c9',
    'c9 = c10',
    'c10 = c11',
    'c11 = c12',
    'c12 = c13',
    'c13 = c14',
    'c14 = 1',
  ].join('\n');
  expect(readProgram(deepChain)).toBeNull();

  // A Query referencing an @Each iterator variable must not pass when also referenced outside @Each.
  const leakedIteratorTool = [
    'root = Card("Leak", [Stack(@Each(rows, "item", Text(q.totals))), Metric("Out", @Count(q.totals))])',
    'rows = [1]',
    'q = Query("usage", {limit: item}, {totals: []})',
  ].join('\n');
  expect(readProgram(leakedIteratorTool)).toBeNull();

  // Static title and container-children reference chains enforce the same 18-level depth cap.
  const deepTitle = [
    'root = Card(t1, [Text("OK")])',
    ...Array.from({ length: 18 }, (_, i) => `t${i + 1} = t${i + 2}`),
    't19 = "Title"',
  ].join('\n');
  expect(readProgram(deepTitle)).toBeNull();

  const deepChildren = [
    'root = Card("Depth", a1)',
    ...Array.from({ length: 16 }, (_, i) => `a${i + 1} = a${i + 2}`),
    'a17 = [Text("OK")]',
  ].join('\n');
  expect(readProgram(deepChildren)).toBeNull();

  // Nested static refs in field options/rules accumulate depth across both hops.
  const nestedSelectOptions = [
    'root = Card("Nested", [Select("Pick", $p, o1)])',
    '$p = 0',
    ...Array.from({ length: 8 }, (_, i) => `o${i + 1} = o${i + 2}`),
    'o9 = [l1, "B"]',
    ...Array.from({ length: 8 }, (_, i) => `l${i + 1} = l${i + 2}`),
    'l9 = "A"',
  ].join('\n');
  expect(readProgram(nestedSelectOptions)).toBeNull();

  // Cached Query maxDepth includes its interval ref chain depth on deeper reuse.
  const deepQueryInterval = [
    'root = Card("Q", [Text(@Count(q.totals)), Stack([Text(@Count(q.totals))])])',
    'q = Query("usage", {limit: 2}, {totals: []}, i1)',
    ...Array.from({ length: 13 }, (_, i) => `i${i + 1} = i${i + 2}`),
    'i14 = 30',
  ].join('\n');
  expect(readProgram(deepQueryInterval)).toBeNull();
});

test('does not double-charge budget for tools, @Each child references, or title references', () => {
  // Real multi-consumer Query + Mutation dashboard (copyResult referenced across status + button).
  const fullUsageDashboard = [
    'root = Card(title, [limitSlider, totalMetric, avgMetric, peakMetric, roundsMetric, roundsRow, copyStatus, refreshBtn, copyBtn])',
    'title = "Token Usage"',
    '$limit = 5',
    'usage = Query("usage", {limit: $limit}, {totals: []})',
    'known = @Count(usage.totals)',
    'limitSlider = Slider("Recent turns", $limit, 1, 8)',
    'totalMetric = Metric("Total", @Sum(usage.totals))',
    'avgMetric = Metric("Average", known > 0 ? @Round(@Avg(usage.totals), 1) : "—")',
    'peakMetric = Metric("Peak", known > 0 ? @Max(usage.totals) : "—")',
    'roundsMetric = Metric("Known", known)',
    'roundsRow = Row(@Each(usage.totals, "t", Badge(t)))',
    'copySummary = "Turns:" + known + " Total:" + @Sum(usage.totals) + " Avg:" + (known > 0 ? @Round(@Avg(usage.totals), 1) : 0) + " Peak:" + (known > 0 ? @Max(usage.totals) : 0)',
    'copyResult = Mutation("copyText", {text: copySummary})',
    'copyStatus = copyResult.status == "success" ? Text("Copied") : (copyResult.status == "error" ? Text("Failed") : Text(" "))',
    'refreshBtn = Button("Refresh", @Run(usage), "secondary")',
    'copyBtn = Button("Copy", @Run(copyResult), "primary")',
  ].join('\n');
  const parsedDashboard = readProgram(fullUsageDashboard);
  expect(parsedDashboard).not.toBeNull();
  expect(parsedDashboard?.title).toBe('Token Usage');

  // Shared derived expression across 6-month chart + metrics fits within 768 budget while
  // overflowing the 768 budget by one shared term still rejects.
  const makeBudgetCard = (repeats: number) =>
    [
      'root = Card(title, [Stack(items), m1, m2, m3])',
      'title = "Sales"',
      'rows = [{amount: 10}, {amount: 20}]',
      'base = 1 + 2 + 3 + 4 + 5 + 6 + 7 + 8 + 9 + 10',
      `sum = ${Array.from({ length: repeats }, () => 'base').join(' + ')}`,
      'm1 = Metric("M1", sum)',
      'm2 = Metric("M2", sum)',
      'm3 = Metric("M3", sum)',
      'items = @Each(rows, "r", Text(@Round(r.amount)))',
    ].join('\n');
  let maxPassing = 0;
  for (let r = 1; r <= 20; r++) {
    if (readProgram(makeBudgetCard(r))) maxPassing = r;
  }
  expect(maxPassing).toBeGreaterThan(0);
  expect(readProgram(makeBudgetCard(maxPassing))?.title).toBe('Sales');
  expect(readProgram(makeBudgetCard(maxPassing + 1))).toBeNull();
});

test('hides a dynamic chart with mismatched query length instead of crashing the card', async () => {
  host.usage.mockReturnValueOnce([1200, 1500]);
  const { root } = await interactive(
    'root = Card("Usage", [days, chart])\n$days = 2\ndays = Slider("Days", $days, 1, 3)\ndata = Query("usage", {limit: $days}, {totals: []})\nchart = BarChart("Tokens", ["A", "B", "C"], data.totals)',
  );
  expect(root.findAllByType('BarChart')).toHaveLength(0);
  expect(root.findByType('Slider').props.value).toBe(2);

  host.usage.mockReturnValueOnce([1200, 1500, 1800]);
  await act(async () => root.findByType('Slider').props.onValueChange(3));
  expect(root.findByType('BarChart').props.points).toHaveLength(3);
});

test('an unresolved edit resolves through subscribeHistory without replacing host', () => {
  const source = 'root = Card("Budget",[total])';
  let baseReady = false;
  const listeners = new Set<() => void>();
  const stableHost = {
    ...host,
    previous: () =>
      baseReady
        ? { scope: 'prior-subscribed', source: source + '\ntotal = Metric("Total", 50)' }
        : undefined,
    subscribeHistory: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
  act(() => {
    renderer = create(
      <GenerativeUI
        source={source}
        scope="later-subscribed"
        host={stableHost}
        fallback={<>Original</>}
      />,
    );
  });
  expect(renderer.toJSON()).toBe('Original');
  expect(listeners.size).toBe(1);
  baseReady = true;
  act(() => {
    for (const listener of listeners) listener();
  });
  expect(renderer.root.findByType('Result').props.children).toBe(50);
  expect(listeners.size).toBe(0);
});

test('cached validation keeps in-memory input state isolated per scope across remounts', () => {
  const source =
    'root = Card("Share",[Slider("Days",$days,1,9),Metric("Cost",$days*10)])\n$days = 3';
  act(() => {
    renderer = create(<GenerativeUI scope="scope-a" source={source} fallback={<>Original</>} />);
  });
  act(() => renderer.root.findByType('Slider').props.onValueChange(7));
  expect(renderer.root.findByType('Result').props.children).toBe(70);
  act(() => renderer.unmount());

  act(() => {
    renderer = create(<GenerativeUI scope="scope-b" source={source} fallback={<>Original</>} />);
  });
  expect(renderer.root.findByType('Slider').props.value).toBe(3);
  expect(renderer.root.findByType('Result').props.children).toBe(30);
  act(() => renderer.unmount());

  act(() => {
    renderer = create(<GenerativeUI scope="scope-a" source={source} fallback={<>Original</>} />);
  });
  expect(renderer.root.findByType('Slider').props.value).toBe(7);
  expect(renderer.root.findByType('Result').props.children).toBe(70);
});

test('permanently invalid or rejected cards do not stay subscribed to history updates', () => {
  const listeners = new Set<() => void>();
  let base: { scope: string; source: string } | undefined;
  const stableHost = {
    ...host,
    previous: jest.fn(() => base),
    subscribeHistory: jest.fn((listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    }),
  };

  act(() => {
    renderer = create(
      <GenerativeUI
        source={'not valid openui ('}
        scope="invalid-syntax"
        host={stableHost}
        fallback={<>Original</>}
      />,
    );
  });
  expect(renderer.toJSON()).toBe('Original');
  expect(stableHost.subscribeHistory).not.toHaveBeenCalled();

  act(() => {
    renderer.update(
      <GenerativeUI
        source={'root = Card("Too big", [Text("' + 'A'.repeat(8192) + '")])'}
        scope="oversized"
        host={stableHost}
        fallback={<>Original</>}
      />,
    );
  });
  expect(renderer.toJSON()).toBe('Original');
  expect(stableHost.subscribeHistory).not.toHaveBeenCalled();

  // A valid patch waits while base is absent, then unsubscribes once a non-matching base arrives.
  act(() => {
    renderer.update(
      <GenerativeUI
        source={'total = Metric("Cost", 50)'}
        scope="unmatched-patch"
        host={stableHost}
        fallback={<>Original</>}
      />,
    );
  });
  expect(listeners.size).toBe(1);
  base = { scope: 'other-base', source: 'root = Card("Other", [Text("No total")])' };
  act(() => {
    for (const listener of listeners) listener();
  });
  expect(renderer.toJSON()).toBe('Original');
  expect(listeners.size).toBe(0);
});

test('updating fallback during trailing prose streaming does not rerender a settled card', () => {
  const source = 'root = Card("Stable", [Text("Ready")])';
  act(() => {
    renderer = create(
      <GenerativeUI scope="memo-fallback" host={host} source={source} fallback={<>Original 1</>} />,
    );
  });
  const rendersAfterMount = mockCardRender.mock.calls.length;
  act(() => {
    renderer.update(
      <GenerativeUI scope="memo-fallback" host={host} source={source} fallback={<>Original 2</>} />,
    );
  });
  expect(mockCardRender).toHaveBeenCalledTimes(rendersAfterMount);
});

test('toggling a Select control notifies the message list disclosure hook', () => {
  const source = 'root = Card("Pick", [Select("Tier", $tier, ["Low", "High"])])\n$tier = 0';
  act(() => {
    renderer = create(
      <GenerativeUI scope="select-disclosure" source={source} fallback={<>Original</>} />,
    );
  });
  expect(renderer.root.findByType('ValueText').props.children).toBe('Low');
  expect(mockPreserveReadingPosition).not.toHaveBeenCalled();
  act(() => renderer.root.findByProps({ accessibilityLabel: 'Tier' }).props.onPress());
  expect(mockPreserveReadingPosition).toHaveBeenCalledTimes(1);
  act(() => renderer.root.findAllByType('Option')[1].props.onPress());
  expect(mockPreserveReadingPosition).toHaveBeenCalledTimes(2);
  expect(renderer.root.findByType('ValueText').props.children).toBe('High');
});

test('pure-display trend binds initial key to linked amount and explicit follow-up without sending drafts', async () => {
  const { root, press } = await interactive(`root = Card("",[plot, fare, note])
$month = "May"
$note = ""
months = ["Apr","May","Jun"]
bus = [0,12,null]
plot = Trend("Transit",$month,months,["Bus","Train"],[bus,[6,8,9]],{unit:"trips",ask:"Explain fares"})
fare = Metric("Bus trips",{amount:@At(months,bus,$month),unit:"trips"})
note = TextField("Draft",$note)`);
  const chart = () => root.findByType('LineChart').props;
  expect(chart().points[1].values).toEqual([12, 8]);
  act(() => root.findByType('Input').props.onChangeText('private'));
  expect(root.findByType('Result').props.children).toBe('12\u00a0trips');
  expect(send).not.toHaveBeenCalled();
  await press('Explain fares');
  expect(send).toHaveBeenCalledTimes(1);
  const message = send.mock.calls[0][0];
  expect(message).toContain('May');
  expect(message).toContain('Bus 12');
  expect(message).toContain('Train 8');
  expect(message).not.toMatch(/Draft|private|Apr|Jun/);
});

test('bar trend renders pure-display values alongside the linked metric', async () => {
  const { root } = await interactive(`root = Card("",[plot, detail])
$week = "B"
weeks = ["A", "B", "C"]
costs = [0, 40, null]
plot = Trend("Weekly spend",$week,weeks,["Total"],[costs],{mode:"bar",currency:"GBP",precision:0})
detail = Metric("Current",{amount:@At(weeks,costs,$week),currency:"GBP",precision:0})`);
  expect(root.findByType('BarChart').props.points).toEqual([
    { key: 'A', label: 'A', value: 0 },
    { key: 'B', label: 'B', value: 40 },
    { key: 'C', label: 'C', value: null },
  ]);
  expect(root.findByType('Result').props.children).toBe('£40');
  expect(send).not.toHaveBeenCalled();
});

test('an indirect text draft or a usage query can never become a selection action', async () => {
  const { root, button, press } = await interactive(`root = Card("",[note,plot,usage])
$note = "Local"
note = TextField("Draft",$note)
$month = "Jan"
$day = "Today"
units = $note + "!"
plot = Trend("Budget",$month,["Jan","Feb"],["Rent"],[[4,5]],{unit:units,ask:"Plan"})
data = Query("usage",{limit:1},{totals:[1]})
usage = Trend("Usage",$day,["Yesterday","Today"],["Cost"],[[0,@Sum(data.totals)]],{ask:"Share usage"})`);
  expect(root.findAllByType('LineChart')).toHaveLength(2);
  expect(button('Plan')).toBeUndefined();
  expect(button('Share usage')).toBeUndefined();
  await press('chat.interactive.refresh');
  expect(host.usage).toHaveBeenCalledTimes(2);
  expect(host.share).not.toHaveBeenCalled();
  expect(host.copy).not.toHaveBeenCalled();
  expect(host.open).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
});

test('30-day trend renders all observations directly without zoom chrome', async () => {
  const values = Array.from({ length: 30 }, (_, i) => i + 1);
  const keys = values.map((value) => 'Day ' + value);
  const { root } = await interactive(`root = Card("",[plot])
$day = "Day 15"
plot = Trend("Guests",$day,${JSON.stringify(keys)},["Visitors"],[${JSON.stringify(values)}])`);
  expect(root.findByType('LineChart').props.points).toHaveLength(30);
  expect(root.findAllByType('PageControls')).toHaveLength(0);
  expect(send).not.toHaveBeenCalled();
});

test('pages and diagrams navigate locally and a cycle follows one explicit link at a time', async () => {
  const { root, press } = await interactive(`root = Card("Plan",[pages, done])
$page = "Start"
$step = "Check"
pages = Pages("Page",$page,["Start","Review"],[Text("Welcome"),approval])
approval = Diagram("Steps",$step,["Check","Fix","Done"],["Read","Adjust","Publish"],[["Check","Fix"],["Fix","Check"],["Check","Done"]])
done = Button("Continue")`);
  expect(root.findAllByType('Body').some((node) => node.props.children === 'Welcome')).toBe(true);
  act(() => root.findByType('PageControls').props.onNext());
  await press('Fix');
  expect(root.findAllByType('Body').some((node) => node.props.children === 'Adjust')).toBe(true);
  await press('Check');
  await press('Done');
  expect(root.findAllByType('Body').some((node) => node.props.children === 'Publish')).toBe(true);
  expect(send).not.toHaveBeenCalled();
  await press('Continue');
  expect(send).toHaveBeenCalledWith('Continue');
});

test('bound drawing commands update locally and invalid coordinates keep their description', async () => {
  const { root } = await interactive(`root = Card("",[scene,control])
$x = 12
scene = Drawing("Shadow length",[["line",0,4,$x,4,"accent"]])
control = Slider("Distance",$x,1,400)`);
  expect(root.findByType('Drawing').props.shapes[0][3]).toBe(12);
  act(() => root.findByType('Slider').props.onValueChange(48));
  expect(root.findByType('Drawing').props.shapes[0][3]).toBe(48);
  act(() => root.findByType('Slider').props.onValueChange(340));
  expect(root.findAllByType('Drawing')).toHaveLength(0);
  expect(
    root.findAllByType('Description').some((node) => node.props.children === 'Shadow length'),
  ).toBe(true);
  act(() => root.findByType('Slider').props.onValueChange(64));
  expect(root.findByType('Drawing').props.shapes[0][3]).toBe(64);
  expect(send).not.toHaveBeenCalled();
});

test.each([
  'Trend("Visitors",$x,["Mon","Mon"],["One"],[[2,3]])',
  'Trend("Visitors",$x,["Mon","Tue"],["One","One"],[[2,3],[1,4]])',
  'Trend("Visitors",$x,["Mon","Tue"],["One"],[[1]])',
  'Pages("Days",$x,["Mon","Tue"],[Text("a")])',
  'Diagram("Order",$x,["Mon","Tue"],["a"])',
])('rejects ambiguous or mismatched records before rendering %s', (element) => {
  expect(readProgram('root = Card("",[entry])\n$x = "Mon"\nentry = ' + element)).toBeNull();
});

test('the preview and continuation both exclude a hidden multiline draft', async () => {
  const { root, press } = await interactive(`root = Card("",[toggle,note,go])
$show = true
$note = ""
toggle = Switch("Include note",$show)
note = $show ? TextField("Note",$note,{},true) : null
go = Button("Send",@ToAssistant("Send",{note:$note}))`);
  expect(root.findByType('Input').props.multiline).toBe(true);
  act(() => root.findByType('Input').props.onChangeText('Private draft'));
  act(() => root.findByType('Switch').props.onValueChange(false));
  const preview = 'Send\n• Include note = chat.interactive.off';
  expect(root.findAllByType('Description').some((item) => item.props.children === preview)).toBe(
    true,
  );
  await press('Send');
  expect(send).toHaveBeenCalledWith(preview);
});

test('choice search retains the original option index', async () => {
  const { root, press } = await interactive(`root = Card("",[options,Button("Choose")])
$items = []
options = CheckboxGroup("Extras",$items,["Tea","Water","Lunch","Coffee"])`);
  act(() => root.findByType('Input').props.onChangeText('cof'));
  expect(root.findByType('Option').props.index).toBe(3);
  act(() => root.findByType('Option').props.onPress());
  await press('Choose');
  expect(send).toHaveBeenCalledWith('Choose\n• Extras = Coffee');
});

test('a partial range blocks submission until both local dates are selected', async () => {
  const { root, press, button } = await interactive(
    'root = Card("",[DateRange("Trip",$dates),Button("Plan"),Button("Copy",@Run(save))])\n$dates = ""\nsave = Mutation("copyText",{text:$dates})',
  );
  const picker = () => root.findByType('DateRangePicker').props;
  const startDate = new Date(2028, 1, 29);
  act(() => picker().onValueChange({ startDate }));
  expect(button('Plan')?.disabled).toBe(true);
  await press('Plan');
  await press('common.copy');
  expect(host.copy).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
  act(() => picker().onValueChange({ startDate, endDate: new Date(2028, 2, 1) }));
  await press('common.copy');
  expect(host.copy).toHaveBeenCalledWith('2028-02-29/2028-03-01');
  await press('Plan');
  expect(send).toHaveBeenCalledWith('Plan\n• Trip = 2028-02-29/2028-03-01');
});

test('a new start date replaces the old range across page changes until reset', async () => {
  const { root, press, button } = await interactive(`root = Card("",[pages,reset,Button("Plan")])
$page = "Dates"
$dates = "2028-03-01/2028-03-03"
pages = Pages("Page",$page,["Dates","Info"],[DateRange("Trip",$dates),Text("Info")])
reset = Button("Reset",@Reset($dates))`);
  const picker = () => root.findByType('DateRangePicker').props;
  const startDate = new Date(2028, 3, 1);
  act(() => picker().onValueChange({ startDate }));
  act(() => root.findByType('PageControls').props.onNext());
  expect(root.findAllByType('DateRangePicker')).toHaveLength(0);
  act(() => root.findByType('PageControls').props.onPrevious());
  expect(picker().value).toEqual({ startDate });
  expect(button('Plan')?.disabled).toBe(true);
  await press('Plan');
  expect(send).not.toHaveBeenCalled();
  await press('Reset');
  expect(picker().value).toEqual({
    startDate: new Date(2028, 2, 1),
    endDate: new Date(2028, 2, 3),
  });
  await press('Plan');
  expect(send).toHaveBeenCalledWith('Plan\n• Trip = 2028-03-01/2028-03-03');
});

test('a partial date survives a card remount and can be cleared without submitting the old range', async () => {
  const source =
    'root = Card("",[DateRange("Trip",$dates),Button("Plan")])\n$dates = "2028-03-01/2028-03-03"';
  const initial = await interactive(source);
  const startDate = new Date(2028, 3, 1);
  act(() => initial.root.findByType('DateRangePicker').props.onValueChange({ startDate }));
  act(() => renderer.unmount());
  const { root, button, press } = await interactive(source);
  expect(root.findByType('DateRangePicker').props.value).toEqual({ startDate });
  expect(button('Plan')?.disabled).toBe(true);
  await press('common.clear');
  expect(root.findByType('DateRangePicker').props.value).toEqual({});
  await press('Plan');
  expect(send).toHaveBeenCalledWith('Plan\n• Trip = ');
});

test.each(['2027-02-29/2027-03-01', '2028-03-01/2028-02-29', '2028-01-01'])(
  'rejects an invalid or unordered range %s',
  (range) => {
    expect(
      readProgram('root = Card("",[DateRange("Trip",$dates)])\n$dates = "' + range + '"'),
    ).toBeNull();
  },
);

test.each(['Button($note)', 'Button("Send",@ToAssistant($note))'])(
  'prevents the outgoing message itself from embedding a hidden field in %s',
  (button) => {
    expect(
      readProgram(
        'root = Card("",[note,' +
          button +
          '])\n$note = ""\nnote = false ? TextField("Note",$note) : null',
      ),
    ).toBeNull();
  },
);

test('a legacy partial answer cannot inherit unsent free text', async () => {
  const source =
    'root = Card("",[note,heading])\n$note = ""\nnote = TextField("Note",$note)\nheading = Text("Before")';
  const { root } = await interactive(source);
  act(() => root.findByType('Input').props.onChangeText('Private'));
  const previous = () => ({ scope: source, source });
  act(() =>
    renderer.update(
      <GenerativeUI
        scope="legacy-note"
        source={'heading = Text("After")'}
        host={{ ...host, previous }}
        fallback={<>Original</>}
      />,
    ),
  );
  expect(renderer.root.findByType('Input').props.value).toBe('');
});

test('math choice card selects formula options, renders submit preview detail, and submits exact values', async () => {
  const source = [
    'root = Card("求值", [answer, hint, Button("提交")])',
    '$answer = 0',
    'answer = RadioGroup("计算 $\\\\frac{1}{2} + \\\\frac{1}{2}$", $answer, ["- $\\\\frac{1}{2}$", "$1$", "$\\\\cos(\\\\alpha+\\\\beta)$"])',
    'hint = Details("提示 $\\\\sqrt{2}$", "使用通分公式 $\\\\frac{a}{b}$")',
  ].join('\n');
  const { root, button, press } = await interactive(source);

  const options = root.findAllByType('Option');
  expect(options).toHaveLength(3);
  expect(options.map((node) => node.props.label)).toEqual([
    String.raw`- $\frac{1}{2}$`,
    '$1$',
    String.raw`$\cos(\alpha+\beta)$`,
  ]);
  expect(
    root.findByProps({ flavor: 'github', markdown: String.raw`计算 $\frac{1}{2} + \frac{1}{2}$` }),
  ).toBeDefined();
  expect(
    root.findByProps({ flavor: 'github', markdown: String.raw`提示 $\sqrt{2}$` }),
  ).toBeDefined();
  expect(
    root.findByProps({ flavor: 'github', markdown: String.raw`使用通分公式 $\frac{a}{b}$` }),
  ).toBeDefined();

  act(() => options[1].props.onPress());
  expect(button('提交')).toBeDefined();
  expect(
    root.findByProps({
      flavor: 'github',
      markdown: '提交\n' + String.raw`• 计算 $\frac{1}{2} + \frac{1}{2}$ = $1$`,
    }),
  ).toBeDefined();
  await press('提交');
  expect(send).toHaveBeenCalledWith('提交\n• 计算 $\\frac{1}{2} + \\frac{1}{2}$ = $1$');
});
