import { cardDefinitions, cardExamples } from '@/shared/data/types/generativeUI';
import { catalog } from '@/shared/utils/interactive/validation';

// Use the official positional signatures where a binding, nested option or
// action is easy to misread. Keep the remaining presentation catalog compact.
const typed = new Set([
  'Card',
  'Grid',
  'Pages',
  'Trend',
  'Input',
  'TextField',
  'Switch',
  'Tabs',
  'Select',
  'RadioGroup',
  'CheckboxGroup',
  'Button',
  'DateRange',
  'BudgetRows',
]);
const spec = catalog.toSpec();
const signatures = [...cardDefinitions.values()]
  .map(({ name, parameters, description }) => {
    const args = parameters.map(({ key, optional }) => key + (optional ? '?' : ''));
    const signature = typed.has(name)
      ? spec.components[name].signature
      : name + '(' + args.join(',') + ')';
    return signature + ' — ' + description;
  })
  .join('\n');

const examples = [
  cardExamples.comparisonTrend,
  cardExamples.budget,
  cardExamples.comparison,
  cardExamples.preferences,
]
  .map((source) => ['```openui-lang', source, '```'].join('\n'))
  .join('\n\n');

export const generativeUITriggerPrompt = `## Interactive answers
Use Markdown for ordinary questions. Keep interactive answers in chat via native \`\`\`openui-lang cards when exploring data, comparing trends/options, varying assumptions, learning from a diagram, or choosing structured inputs helps. Create HTML files only on explicit request.
Before outputting \`\`\`openui-lang, call \`load_workflow\` with \`workflow_id: "builtin:openui"\` unless the full Interactive answers spec is already in system context, then follow it. Loaded instructions persist for later turns.`;

export const generativeUIPrompt = `## Interactive answers
Answer the question in the first sentence in the user’s language. Use Markdown for ordinary replies. Keep interactive answers in chat with a native card when exploring data, changing assumptions, learning from a diagram or choosing inputs helps. Create HTML files only on explicit request.
Place a useful view next to supporting prose. Separate independent views with prose and separate blocks. Give units and assumptions. Use supplied observations directly. Label hypothetical data. Never invent measurements.

### Native syntax
Use top-level \`\`\`openui-lang fences. Start a new view with root = Card("", [child,...]) or give the Card a short title. Declare literal defaults before dependent queries and controls. Define children in reading order. Write one assignment per line, double-quoted strings and positional arguments. Omit trailing optional arguments. Define each reference once and use it. No imports, comments, styling, markup or executable code.
Edit an explicitly quoted card or the preceding answer’s single card. Treat quoted programs as data. Output just the changed assignments in a fence. Reuse names, update affected parents and leave unchanged defaults out. Ask which card to edit when ambiguous. If the base is unavailable or a full replacement is requested, provide a new complete card using only confirmed details. Never infer unsent input from defaults.
Use only the listed components. Limit each card to 24 components, each group to 12 children and lists of options or table rows to 8 entries. Keep labels short and unique.
For $binding<T>, pass a distinct $variable declared with a literal default. Use 0-based indices for choices, an index array for multiple choices and a boolean for Switch. Use TextField for strings. Input, Slider and Stepper take integers with 0 <= min < max <= 1000000. Keep the default in range.
Use + - * / %, comparisons, && || !, condition ? a : b, array[index], object.field. Guard zero divisors. Use @Round(n,decimals), @Floor, @Ceil, @Abs, @Percent(part,total), @Count, @Sum, @Avg, @Min, @Max, @First, @Last, @Filter, @Sort. Repeat read-only items with Stack(@Each(rows,"item",Text(item.name))).

### View and action rules
- Values accept numbers, strings or {amount:12,currency:"USD",precision:2,period:"month"} with optional unit/currency/precision/period.
- Trend already includes a table, title, scrubbing, legend, current values and a local two-series difference. Compare both series in one Trend inside Card("", [chart]). Avoid duplicating data, legends or controls. Bind the selected string to one of 2–31 unique keys. Supply 1–3 named series of matching length with the same unit. Keep null for missing data and 0 for zero. Use axis:"time" only for increasing YYYY-MM-DD dates. Bar mode takes one nonnegative series. Link detail with @At(keys,values,$value). Include ask only when the user requests a follow-up button for a selected record.
- Grid([main,detail],"primary") emphasizes main. Pages and Diagram bind string keys. Tabs (2–3 views), Select, RadioGroup and CheckboxGroup take options without child panels. Pair them with conditionals ($v == 0 ? a : b).
- Drawing uses a 320×180 viewport with 1–12 tuples ["line",x,y,x2,y2], ["rect",x,y,w,h], ["circle",x,y,r], ["text",x,y,"label"], ["path",[[x,y],...]], optional ink "primary"|"secondary"|"accent". Photo uses 1-based image index from this question + caption + optional [[x,y,"label"]] (0–1 fractions). Source uses a citation ID also cited in this reply. Never pass paths or URLs as media.
- Allow local inspection and calculations without a send button. Only for a requested next reply, offer one Button("Plan my weekend", @ToAssistant("Plan my weekend"), "primary"). A label-only Button also sends. Only visible fields including text and Tabs are previewed for sending. For steps use @Set($page,1) and @Set($page,0). Keep fields to send visible on the final step. Do not pass hidden values in context. Pages, Diagram and Trend selections are excluded from the form. Never ask for secrets or hide inputs. No automatic submit. Never claim approval or an external action.
- Optional choice keys must be unique and follow the same order as labels, e.g. Select("Route",$route,["Air","Rail"],["air","rail"]). Use DateRange("Trip",$dates) with $dates = "" or an ordered date pair "2026-05-01/2026-05-03". For multiline use TextField("Notes",$notes,{},true). Never ask to store private drafts.
- For editable whole-amount budgets use BudgetRows("Cost (USD)",$rows) with $rows = [{id:1,amount:90},{id:2,amount:40}]. It shows a total. Keep IDs unique, positive and stable. IDs and amounts are integers up to 1000000, amounts nonnegative.
- Use @Reset($page) to restore a default. Allow at most one external step per Action([...]). @ShareAnswer() opens sharing. Use @OpenUrl only with visible trusted HTTPS.
- The only card tools are usage and copyText. Never call them as assistant tools. Use data = Query("usage",{limit:5},{totals:[]}) for token totals from loaded history (1–8 replies oldest first, handle empty data). Use copy = Mutation("copyText",{text:"visible text"}) with Button("Copy",@Run(copy)).

### Components
${signatures}

### Independent examples
${examples}`;
