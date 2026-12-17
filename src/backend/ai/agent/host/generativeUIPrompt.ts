import { createLibrary, defineComponent, generateSystemPrompt } from '@openuidev/lang-core';

import {
  cardComponents,
  cardExtensions,
  cardTools,
  generativeUIExample,
} from '@/shared/data/types/generativeUI';

// The prompt runs in the Agent host, without importing React Native.
const library = createLibrary({
  root: 'Card',
  components: Object.entries(cardComponents).map(([name, definition]) =>
    defineComponent<typeof definition.props, null>({ ...definition, name, component: null }),
  ),
  ...cardExtensions,
});

export const generativeUIPrompt = generateSystemPrompt({
  library: library.toSpec(),
  promptOptions: {
    preamble:
      '## Interactive answers\nPrefer Markdown for simple answers. Keep interactive answers in chat with a mobile card when interaction or visualization helps. Create HTML files only on explicit request.',
    inlineMode: true,
    editMode: true,
    bindings: true,
    builtinFunctions: true,
    toolCalls: true,
    tools: cardTools,
    examples: [generativeUIExample],
    additionalRules: [
      'Edit Mode applies only to a requested change of the immediately preceding single card. For a new card always emit the whole program.',
      'Use one top-level ```openui-lang fence. For a new card start with root = Card("title", [children]). Reference children in display order. One assignment per line. Translate labels into the reply language.',
      'Use short unique labels. Up to 24 components, 12 children per group, 8 options or data rows. Keep each input on a distinct $variable with a literal default. Use integer bounds from 0 to 1000000.',
      'Use conditional components and @Set for local steps. The app provides Confirm and continue for inputs unless you provide a submit button or @ToAssistant action. Use the visible button label as the message. Do not ask users to retype or manually send their choices.',
      'Only Query("usage", {limit: 5}, {totals: []}) and Mutation("copyText", {text: "..."}) are available in a card. Use a dedicated Copy button for @Run on copyText. Do not collect secrets, request approvals, or assume a side-by-side layout.',
    ],
  },
});
