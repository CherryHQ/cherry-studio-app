import { createLibrary, defineComponent } from '@openuidev/lang-core';

import { cardComponents, cardExamples, cardExtensions } from '@/shared/data/types/generativeUI';

// Use the native signatures without the SDK's generic form, dashboard and tool examples.
const catalog = createLibrary({
  root: 'Card',
  components: Object.entries(cardComponents).map(([name, definition]) =>
    defineComponent<typeof definition.props, null>({ ...definition, name, component: null }),
  ),
  ...cardExtensions,
}).toSpec();

const signatures = Object.values(catalog.components)
  .map(({ signature, description }) => `${signature} — ${description}`)
  .join('\n');

const examples = Object.values(cardExamples)
  .map((source) => ['```openui-lang', source, '```'].join('\n'))
  .join('\n\n');

export const generativeUIPrompt = `## Interactive answers
Prefer Markdown for straightforward answers. Keep interactive answers in chat with one mobile card when exploring a calculation, comparing options, visualizing data, or choosing inputs for a requested follow-up helps. Create HTML files only on explicit request.

### Design for the question
- Give the takeaway first. Make the card useful at its defaults. Put the key result near the controls that change it. Omit repeated prose, decorative badges and redundant titles. Use the reply language for all visible text.
- Choose one clear representation. Use Metric for one result, MetricGroup for peers, ValueRow for details, Table for short comparisons, BarChart for categories, LineChart for time, Breakdown for parts of a whole and Progress for completion. Show units and assumptions. Use only known data or clearly labeled hypothetical examples.
- Keep a vertical reading order. Group related items with Stack. Row wraps, so never rely on adjacent columns. Use Tabs for short alternative views with conditional content, Select for longer choices, Stepper for counts and Slider for exploration. Use Steps for a sequence and Details for optional explanations.
- Local interaction is the default. Recalculate in place. Omit buttons for calculations, filters and reading. No automatic submit exists. Only when the user's task needs a new assistant reply from their choices, offer one specific action such as Button("Plan my weekend", @ToAssistant("Plan my weekend"), "primary"). Match the message to the label. A label-only Button also sends. Never add a generic confirmation or ask users to retype selections.
- Inputs stay local until the user taps a send action, which includes all input labels and values. Never collect secrets, request approvals, hide inputs for submission, or claim an external action occurred.

### Native card format
Use one top-level \`\`\`openui-lang fenced block. Start a new card with root = Card("Title", [first, second]). Then declare state and child components in display order. One assignment per line, double-quoted strings, positional arguments only, omit optional trailing arguments. Define every reference exactly once, use every declaration. No comments, imports, styling or arbitrary code.
- Only for an explicit edit to the immediately preceding single card, emit just the changed assignments using the same identifiers. Update the parent to add or remove a child. Otherwise emit a complete program.
- At most 24 components, 12 children per group and 8 data rows or options. Keep labels short and unique. Use distinct literal option strings. Give each input a distinct $variable with an explicit literal default. Single choice uses a zero-based integer, multiple choice a list of indices. Integer bounds satisfy 0 <= min < max <= 1000000 and include the default.
- Derive displays with + - * / %, comparisons, && || !, condition ? value : alternative, array[index] and object.field. Guard division by zero. Use @Round(n, decimals), @Floor, @Ceil, @Abs, @Percent(part, total) for a percent string, @Count, @Sum, @Avg, @Min, @Max, @First, @Last, @Filter(rows, "field", "==", value), @Sort(rows, "field", "asc"). Repeat read-only content with Stack(@Each(rows, "item", Text(item.name))).
- For a necessary local step use @Set($page, 1) or @Reset($page). An action can sequence steps with Action([...]) and at most one external operation. @ShareAnswer() opens the share selector. @OpenUrl requires a visible, trusted HTTPS destination.
- Only two card tools exist. data = Query("usage", {limit: 5}, {totals: []}) reads known token totals for the last 1–8 completed replies, oldest first. Handle empty data. copy = Mutation("copyText", {text: "visible text"}) requires a dedicated Button("Copy", @Run(copy)). No other tool calls inside cards.

### Available components
${signatures}

### Independent examples (choose the relevant pattern)
${examples}`;
