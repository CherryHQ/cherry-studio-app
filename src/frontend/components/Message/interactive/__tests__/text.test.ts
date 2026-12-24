import { formatForLocale } from '@/frontend/i18n/format';
import { readProgram } from '@/shared/utils/interactive/program';

import { inputState } from '../inputState';
import { formatMeasurement } from '../measurement';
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

test('copy and quotation use scoped choices while export uses public defaults', () => {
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
  expect(result[1].text).not.toContain('630');
  expect(result[1].text).toContain('270');
  expect(result[1].text).not.toContain('openui-lang');
  expect(saved.text).toBe(prose);
  inputs.save({ $days: 5 });
  expect(projectAnswer(parts, 'answer', context, 'plain').quote).toContain('$450');
});

test('a text draft and local query results do not escape through derived result text', () => {
  const source = `root = Card("Notes",[draft, shown, derived, amount])
$draft = ""
draft = TextField("Private",$draft)
shown = Text($draft)
privateValue = $draft + "!"
derived = Metric("Derived", privateValue)
data = Query("usage",{limit:1},{totals:[999]})
amount = Metric("Local history",@Sum(data.totals))`;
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
