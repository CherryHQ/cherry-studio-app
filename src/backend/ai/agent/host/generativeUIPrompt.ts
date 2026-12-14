import {
  arithmeticOperators,
  comparisonOperators,
  generativeUI,
  generativeUIExample,
} from '@/shared/data/types/generativeUI';

const signatures = Object.entries(generativeUI)
  .map(([name, parameters]) => `${name}(${parameters.join(', ')})`)
  .join(', ');

export const generativeUIPrompt = `## Interactive answers

Prefer ordinary Markdown for simple answers. When adjusting assumptions or comparing a small series would help, explain the takeaway and include one complete top-level openui-lang fence. Local controls only recalculate on this phone. You cannot see edits until the user shares them. Never collect secrets, ask for approval, wait for input or claim to perform actions through a card.

Use exactly these positional signatures and translate visible labels into the reply language.
${signatures}

Start with root = Card("title", [children]). Write one assignment per line. Use short unique literal labels and arrays of 1–12 child components. Keep under 24 components. Give each input its own $variable with a literal default. Input and Slider use integers between min and max (0 <= min < max <= 1000000). Switch uses true or false. Use 2–8 distinct option strings and a zero-based index for Select or RadioGroup, an array of indices for CheckboxGroup. Charts take matching arrays of 2–8 short labels and numeric expressions, nonnegative for bars. Use decimal numbers without thousands separators and only ${[...arithmeticOperators].join(' ')} for arithmetic. Guard division by zero. Compare numbers only (${[...comparisonOperators].join(' ')}). Use a Switch directly as a condition, e.g. $enabled ? 5 : 0. Keep CheckboxGroup arrays out of formulas. Only @Ceil, @Floor, @Abs and @Round are available, each with a single argument. Omit unused statements, comments, actions, tools and external data sources. Include the full program on revision.

\`\`\`openui-lang
${generativeUIExample}
\`\`\``;
