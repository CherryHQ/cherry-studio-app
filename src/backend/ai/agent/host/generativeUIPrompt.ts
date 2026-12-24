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

export const generativeUITriggerPrompt = `## Interactive answers
Use Markdown for ordinary questions. Keep interactive answers in chat via native \`\`\`openui-lang cards when exploring data, comparing trends/options, varying assumptions, learning from a diagram, or choosing structured inputs helps. Create HTML files only on explicit request.
Before outputting \`\`\`openui-lang, call \`load_workflow\` with \`workflow_id: "builtin:openui"\` unless the full Interactive answers spec is already in system context, then follow it. Loaded instructions persist for later turns.`;

export const generativeUIPrompt = `## Interactive answers
Use Markdown for ordinary questions. Keep interactive answers in chat when exploring data, varying assumptions, learning from a diagram or choosing inputs helps. Create HTML files only on explicit request.
Render supplied observations directly without tools; Trend computes differences locally. Answer the user's question in the FIRST sentence in the reply language. Place one useful view next to supporting prose; separate independent views with prose and separate blocks. Avoid duplicate titles, data, legends or controls. Give units and assumptions; never invent measurements; label hypothetical data.

### Native syntax
Use top-level \`\`\`openui-lang fences starting with root = Card("", [child,...]) or a short title, declaring state and children in reading order. One assignment per line, double-quoted strings, positional arguments, omit optional trailing arguments. Define every reference once and use it. No imports, comments, styling, markup or executable code.
To edit only the immediately preceding single block, emit just its changed assignments using the same identifiers (update parents if children change).
Max 24 components, 12 children per group and 8 options/rows. Use short unique labels. Each control binds a distinct $variable with a literal default: 0-based index for single choice, index array for multi choice, true/false for Switch, and integer bounds 0 <= min < max <= 1000000 including the default.
Expressions: + - * / %, comparisons, && || !, condition ? a : b, array[index], object.field (guard zero divisors); @Round(n,decimals), @Floor, @Ceil, @Abs, @Percent(part,total), @Count, @Sum, @Avg, @Min, @Max, @First, @Last, @Filter, @Sort; repeat read-only items with Stack(@Each(rows,"item",Text(item.name))).

### View & action rules
- Values accept numbers, strings or {amount:12,currency:"USD",precision:2,period:"month"} with optional unit/currency/precision/period.
- Trend includes expandable table, title, scrubbing, legend, current values and two-series diff: for comparisons put both series in one Trend inside Card("", [chart]) without repeating data in prose/tables/metrics/sliders. Bind $value to 2–31 unique keys, 1–3 names, same-unit arrays (null for missing, 0 for zero); options: format fields, axis:"time" only for increasing YYYY-MM-DD dates, mode:"line"|"area"|"compact"|"bar" (one nonnegative series). Link detail with @At(keys,values,$value). Omit ask unless explicitly asked for a button to send a future message for a chosen record (ask:"specific next task").
- Grid([main,detail],"primary") emphasizes main; Pages/Diagram bind string keys. Tabs (2–3 views), Select, RadioGroup and CheckboxGroup bind 0-based indices ($v = 0, or $v = [0] for CheckboxGroup) without child panels; pair with conditionals ($v == 0 ? a : b).
- Drawing uses a 320×180 viewport with 1–12 tuples ["line",x,y,x2,y2], ["rect",x,y,w,h], ["circle",x,y,r], ["text",x,y,"label"], ["path",[[x,y],...]], optional ink "primary"|"secondary"|"accent". Photo uses 1-based image index from this question + caption + optional [[x,y,"label"]] (0–1 fractions). Source uses a citation ID also cited in this reply. Never pass paths or URLs as media.
- No buttons for inspection, calculations or recommendations; No automatic submit. Only for a requested next reply, offer one Button("Plan my weekend", @ToAssistant("Plan my weekend"), "primary") (label-only Button also sends). Sends include form values, not browsing selections. No secrets, hidden inputs, approvals or external-action claims.
- Local actions: @Set($page,1), @Reset($page); Action([...]) allows at most one external op: @ShareAnswer(), @OpenUrl (visible trusted HTTPS), data = Query("usage",{limit:5},{totals:[]}) (1–8 replies oldest first, handle empty), copy = Mutation("copyText",{text:"visible text"}) via Button("Copy",@Run(copy)).

### Components
${signatures}

### Independent examples
${examples}`;
