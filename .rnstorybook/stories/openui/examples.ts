import { createCodeBlockMarkdown } from '@cherrystudio/ui/markdown';
import { generateSystemPrompt } from '@openuidev/react-lang';

import { library } from './OpenUILibrary';

export const coffee = `root = Card("Coffee stand", [price, cups, profit, breakEven, comparison])
$price = 15
$cups = 50
price = Parameter("Unit price", $price, 5, 30)
cups = Parameter("Cups sold", $cups, 1, 100)
sales = $price * $cups
cost = 300 + 5 * $cups
profit = Metric("Daily profit", sales - cost)
breakEven = Metric("Break-even cups", $price > 5 ? @Ceil(300 / ($price - 5)) : "No break-even")
comparison = Bars("Daily amounts", ["Sales", "Costs"], [sales, cost])`;

export const video = `root = Card("Video size", [rate, length, size])
$rate = 8
$seconds = 60
rate = Parameter("Bitrate (Mbps)", $rate, 1, 100)
length = Parameter("Duration (seconds)", $seconds, 1, 600)
size = Metric("File size (MB)", $rate * $seconds / 8)`;

export function calculatorPrompt() {
  return generateSystemPrompt({
    library: library.toSpec(),
    promptOptions: {
      preamble:
        'For every reply, including revisions, return one complete, self-contained calculator in a single openui-lang Markdown fence. Start with root = Card(...) and include all definitions.',
      bindings: true,
      toolCalls: false,
      additionalRules: [
        'Use only Card, Parameter, Metric and Bars. Bind each Parameter to a distinct integer $variable.',
        'Calculate results from those variables. Handle division by zero explicitly.',
      ],
      examples: [createCodeBlockMarkdown(video, 'openui-lang')],
    },
  });
}
