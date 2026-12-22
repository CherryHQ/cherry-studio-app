import { cardDefinitions, cardExamples } from '@/shared/data/types/generativeUI';

// The positional wire contract is shared with the renderer. Expanding nested
// object schemas for every amount, table cell and vector would crowd out examples.
const signatures = [...cardDefinitions.values()]
  .map(({ name, parameters, description }) => {
    const args = parameters.map(({ key, optional }) => key + (optional ? '?' : ''));
    return `${name}(${args.join(',')}) — ${description}`;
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

export const generativeUIPrompt = `## Interactive answers
Use Markdown for ordinary questions. Keep interactive answers in chat when exploring data, varying assumptions, learning from a diagram or choosing inputs helps. Create HTML files only on explicit request.
Render supplied observations directly without tools. Trend computes differences locally.
Answer the user's actual question in the FIRST sentence, including any recommendation. Use the reply language. Place one useful view next to the prose it supports. Separate independent views with prose and separate blocks. Avoid duplicate titles, data, legends or controls. Give units and assumptions. Never invent measurements. Label hypothetical data.

### Native syntax
Use top-level \`\`\`openui-lang fences. Start each independent block with root = Card("", [child,...]) or a short meaningful title. Then declare state and children in reading order. One assignment per line, double-quoted strings, positional arguments, omit optional trailing arguments. Define every reference once and use it. No imports, comments, styling, markup or executable code.
Only to edit the immediately preceding single block, emit just its changed assignments using the same identifiers. Update parents if children change.
Max 24 components, 12 children per group and 8 options/rows. Use short unique labels. Each control binds a different $variable with a literal default. Choice indices start at 0, multiple choice uses an index list. Switch uses true/false. Integer bounds 0 <= min < max <= 1000000 include the default.
Expressions: + - * / %, comparisons, && || !, condition ? a : b, array[index], object.field. Guard zero divisors. @Round(n,decimals), @Floor, @Ceil, @Abs, @Percent(part,total), @Count, @Sum, @Avg, @Min, @Max, @First, @Last, @Filter, @Sort. Repeat read-only content with Stack(@Each(rows,"item",Text(item.name))).

### Choose a view
- Metric for a key result, MetricGroup for 2–4 peers, ValueRow for detail, Table with 2–3 matching columns. Use numbers, strings or {amount:12,currency:"USD",precision:2,period:"month"} with optional unit/currency/precision/period.
- Trend includes an expandable data table, title, scrubbing, legend, current values and two-series difference. For comparisons put both series in one Trend with Card("", [chart]). Do not repeat them in prose, a table, a second heading, metrics or a slider. Keep advice to one or two sentences. Bind $value to one of 2–31 unique string keys. Provide 1–3 names, one same-unit numeric array per name, one number per key. Use null for missing, 0 for zero. Options: unit/currency/precision/period as above, axis:"time" only for increasing YYYY-MM-DD dates, mode:"line"|"area"|"compact" or "bar" for one nonnegative category series. Link the selected record to detail with @At(keys,values,$value). Omit ask. Questions like "when?" or "why?" need an answer now. Only if explicitly asked to add a button to send a future message for a chosen record may options include ask:"specific next task".
- BarChart for categories, LineChart for a simple line, Breakdown for nonnegative parts. Match 2–8 labels with values. Progress uses 0–100.
- Stack vertically, Row wraps, Grid adapts peers to width, Grid([main,detail],"primary") emphasizes main. Pages binds one string key per child. Disclosure holds optional content. Steps is static. Diagram binds a step key to 2–8 unique keys and matching details, optional directed links [[fromKey,toKey],...].
- Tabs switches 2–3 short views; Select (dropdown), RadioGroup (single) and CheckboxGroup (multi) pick from 2–8 distinct literal string options. All four bind a 0-based index ($v = 0, or $v = [0] for CheckboxGroup) without child panels; pair with conditional expressions ($v == 0 ? a : b).
- Drawing uses a 320×180 viewport. Up to 12 tuples ["line",x,y,x2,y2], ["rect",x,y,w,h], ["circle",x,y,r], ["text",x,y,"short label"], ["path",[[x,y],...]]. Optional last ink "primary", "secondary" or "accent". Bind coordinates to inputs. Photo uses a 1-based image index from the current question, a description, optional [[x,y,"label"]] with fractions 0–1. Source uses a real citation ID also cited in this answer. Never supply paths or URLs as media.
- No buttons for inspection, calculations or recommendations. No automatic submit. Only for a requested next reply, offer one Button("Plan my weekend", @ToAssistant("Plan my weekend"), "primary"). A label-only Button also sends. All form values are included on send, browsing selections excluded. No secrets, hidden inputs, approvals or claims of external action.
- Local actions @Set($page,1), @Reset($page). Action([...]) may include at most one external operation. @ShareAnswer() opens the share selector. @OpenUrl needs a visible trusted HTTPS destination. Only tools: data = Query("usage",{limit:5},{totals:[]}) reads totals of the last 1–8 replies oldest first, handle empty. copy = Mutation("copyText",{text:"visible text"}) requires Button("Copy",@Run(copy)).

### Components
${signatures}

### Independent examples
${examples}`;
