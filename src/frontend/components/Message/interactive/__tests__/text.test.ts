import { formatForLocale } from '@/frontend/i18n/format';
import { cardExamples } from '@/shared/data/types/generativeUI';

import { inputState } from '../inputState';
import { formatMeasurement } from '../measurement';
import { readProgram } from '../program';
import { summarizeCard } from '../summary';
import { cardScope, hasInteractiveAnswer, projectAnswer, projectTranscriptParts } from '../text';

const labels = {
  format: formatForLocale('en-US'),
  missing: 'Missing',
  on: 'On',
  off: 'Off',
  incomplete: 'Incomplete',
};
const context = { sessionId: 'trip', labels };

test('copied progress uses the app language and keeps fractional values', () => {
  const source = 'root = Card("", [Progress("Complete", 12.5)])';
  const format = formatForLocale('tr-TR');
  expect(summarizeCard({ scope: 'progress', source }, { ...labels, format })).toContain('%12,5');
});
const days = `root = Card("Travel", [control, total])
$days = 3
control = Stepper("Days",$days,1,10)
total = Metric("Total",{amount:$days*90,currency:"USD",precision:0})
`;
const fence = '~~~openui-lang\n' + days + '~~~\n';
const textPart = (text: string) => ({ type: 'text', text }) as const;

test('prose, nested examples and stray mentions do not offer an interactive action', () => {
  expect(hasInteractiveAnswer([textPart('Use `openui-lang` for this.')])).toBe(false);
  expect(hasInteractiveAnswer([textPart('~~~~md\n' + fence + '~~~~')])).toBe(false);
  expect(hasInteractiveAnswer([textPart(fence)])).toBe(true);
});

test('copy, quotation and export read the same scoped values across two inline regions', () => {
  const prose =
    'Start\n\n' + fence + '\nMiddle\n\n' + fence + '\nSee [notes][1].\n\n[1]: https://example.org';
  const parts = [{ type: 'reasoning', text: 'Internal' } as const, textPart(prose)];
  const scope = cardScope('trip', 'answer', 'answer:0', 'block:openui-lang:1');
  const inputs = inputState(scope, days, readProgram(days)!.fields);
  inputs.save({ $days: 7 });
  const { replacements, quote } = projectAnswer(parts, 'answer', context, 'plain');
  expect(replacements.get(1)).toBe(
    prose
      .replace(fence, 'Travel\nDays · 3\nTotal · $270\n')
      .replace(fence, 'Travel\nDays · 7\nTotal · $630\n'),
  );
  expect(quote).toBe('Travel\nDays · 3\nTotal · $270\n\nTravel\nDays · 7\nTotal · $630');
  expect(projectAnswer(parts, 'unrelated', context, 'plain').quote).not.toContain('630');
  expect(
    projectAnswer(parts, 'answer', { ...context, sessionId: 'other' }, 'plain').quote,
  ).not.toContain('630');
  const thought = { id: 't', type: 'reasoning', state: 'done', text: 'Internal' } as const;
  const saved = { id: 'final-id', type: 'text', state: 'done', text: prose } as const;
  const result = projectTranscriptParts([thought, saved], 'answer', context);
  expect(result[0]).toBe(thought);
  expect(result[1].text).toContain('630');
  expect(result[1].text).not.toContain('openui-lang');
  expect(saved.text).toBe(prose);
  inputs.save({ $days: 5 });
  expect(projectAnswer(parts, 'answer', context, 'plain').quote).toContain('$450');
});

test('a table exports the original rows with localized amounts and status text but no actions', () => {
  expect(summarizeCard({ scope: 'stock', source: cardExamples.inventory }, labels)).toBe(
    [
      'Sample inventory',
      'Item Mini · Price $9.00 · Stock Available',
      'Item Pro · Price $19.00 · Stock Sold out',
    ].join('\n'),
  );
});

test('export pairs named observations by category and keeps signed rankings in display order', () => {
  expect(summarizeCard({ scope: 'sales', source: cardExamples.sales }, labels)).toBe(
    [
      'Sample sales',
      'Orders',
      'Apr · Store 10 · Online 8',
      'May · Store 16 · Online 11',
      'Jun · Store 12 · Online 15',
    ].join('\n'),
  );
  const source =
    'root = Card("",[BarChart("Net",["A","B","C","D"],[-2,null,4,0],{mode:"ranking",unit:"kg"})])';
  expect(summarizeCard({ scope: 'rank', source }, labels)).toBe(
    'Net\nC · 4\u00a0kg\nD · 0\u00a0kg\nA · -2\u00a0kg\nB · Missing',
  );
});

test('table badges and series cannot publish local state or usage data', () => {
  const source = `root = Card("Private",[draft,items,plot])
$draft = "Do not share"
draft = TextField("Note",$draft)
items = Table(["Plan","Notes"],[["Basic",{badge:$draft}]])
data = Query("usage",{limit:2},{totals:[901,902]})
plot = BarChart("Activity",["A","B"],[[1,2],data.totals],{mode:"grouped",names:["Plan","Tokens"]})`;
  expect(summarizeCard({ scope: 'private-data', source }, labels)).toBe('Private');
});

test('a preview exports the full ordered shortlist with status text and no decoration', () => {
  expect(summarizeCard({ scope: 'shortlist', source: cardExamples.shortlist }, labels)).toBe(
    [
      'Sample commute',
      '1. Train · 18 min · $4 · Fastest',
      '2. Bus · 32 min · $2',
      '3. Walk · 55 min · Free',
      'Peak hours · Allow extra time for transfers.',
    ].join('\n'),
  );
});

test('a list shares measured zeroes, flat changes and text independently of icons and actions', () => {
  const source = `root = Card("",[Icon("clock"),items,amount])
items = List([ListItem("Walk",{value:{amount:0,unit:"min"}},[Button("Select")]),ListItem("Wait")],"bullet")
amount = Metric("Delay",0,{delta:0,trend:"flat"})`;
  expect(summarizeCard({ scope: 'zeroes', source }, labels)).toBe(
    '• Walk · 0\u00a0min\n• Wait\nDelay · 0 · → 0',
  );
});

test('a mixed list counts repeated entries and skips empty branches before numbering', () => {
  const source = `root = Card("",[items])
names = ["Bus","Bike"]
items = List([ListItem("Walk"),null,@Each(names,"name",ListItem(name))],"number",2)`;
  expect(summarizeCard({ scope: 'mixed-items', source }, labels)).toBe('1. Walk\n2. Bus\n3. Bike');
});

test('a text draft and local query results do not escape through derived result text', () => {
  const source = `root = Card("Notes",[draft, shown, derived, amount, items, note, change])
$draft = ""
draft = TextField("Private",$draft)
shown = Text($draft)
privateValue = $draft + "!"
derived = Metric("Derived", privateValue)
data = Query("usage",{limit:1},{totals:[999]})
amount = Metric("Local history",@Sum(data.totals))
items = List([ListItem("Private",{description:privateValue}),ListItem("Usage",{value:@Sum(data.totals)})])
note = Alert("Reminder","info",privateValue)
change = Metric("Change",0,{delta:privateValue})`;
  const scope = 'local-note';
  inputState(scope, source, readProgram(source)!.fields).save({ $draft: 'personal draft' });
  expect(summarizeCard({ scope, source }, labels)).toBe('Notes');
});

test('the stored inspection key controls the displayed page and measured differences, including zero', () => {
  const source = `root = Card("",[plot,plan])
$time = "Noon"
$place = "West"
plot = Trend("Visits",$time,["Noon","Evening"],["A","B"],[[null,0],[4,8]],{unit:"people"})
plan = Pages("Location",$place,["West","East"],[Text("Garden"),Text("River")])`;
  const scope = 'inspection';
  const summary = () => summarizeCard({ scope, source }, labels);
  expect(summary()).toContain('A · Missing');
  expect(summary()).not.toContain('B − A');
  inputState(scope, source, readProgram(source)!.fields).save({ $time: 'Evening', $place: 'East' });
  expect(summary()).toBe(
    'Visits · Evening\nA · 0\u00a0people\nB · 8\u00a0people\nB − A · 8\u00a0people\nLocation · East\nRiver',
  );
});

test('a truncated answer stays readable, with no raw program or implicit follow-up', () => {
  const part = textPart(
    'Before\n\n~~~openui-lang\n' + days.split('total = Metric')[0] + 'total = Metric("Price",',
  );
  const { replacements, quote } = projectAnswer([part], 'partial', context, 'plain');
  expect(replacements.get(0)).toBe('Before\n\nTravel\nDays · 3\nIncomplete');
  expect(quote).toBe('');
});

test('currency, units and periods come from the answer while separators follow the current locale', () => {
  expect(
    formatMeasurement(
      { amount: 1234.56, currency: 'EUR', precision: 1, period: 'year' },
      formatForLocale('en-US'),
    ),
  ).toBe('€1,234.6\u00a0/\u00a0year');
  expect(formatMeasurement({ amount: 0, precision: 2, unit: 'kg' }, formatForLocale('de-DE'))).toBe(
    '0,00\u00a0kg',
  );
  expect(formatMeasurement({ amount: null, unit: 'kg' }, formatForLocale('en-US'))).toBe('—');
  expect(formatMeasurement('€12.40 / day', formatForLocale('de-DE'))).toBe('€12.40 / day');
});
