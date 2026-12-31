import { prepareMathMarkdown } from '../prepare-math-markdown';

describe('prepareMathMarkdown', () => {
  test.each([
    'Plain text without math',
    '',
    'Price is $5',
    'Total $1,400 budget',
    'Range $5-$10',
    'From $5 to $10',
    'Rate $5/$10',
    'Cost $5.00 ($10.00)',
    'Only $4 left',
    String.raw`Escaped \$100`,
    String.raw`Price \$5 today`,
    'Trailing $',
    'Empty $$ $$ block',
    'Whitespace $ a + b $ flanked',
    String.raw`Citation \[1\] only`,
    'Double dollar $$unclosed',
    'a$x$b',
    '$x$b',
  ])('returns null for non-math text: %s', (input) => {
    expect(prepareMathMarkdown(input)).toBeNull();
  });

  test.each([
    [String.raw`$\frac{1}{2}$`, String.raw`$\frac{1}{2}$`],
    [String.raw`$\cos(\alpha+\beta)$`, String.raw`$\cos(\alpha+\beta)$`],
    ['$x^2$', '$x^2$'],
    [String.raw`$\sqrt{a+b}$`, String.raw`$\sqrt{a+b}$`],
    ['$1$', '$1$'],
    ['$2$倍', '$2$倍'],
    [String.raw`中文$\frac{1}{2}$中文`, String.raw`中文$\frac{1}{2}$中文`],
    ['$a$ 与 $b$', '$a$ 与 $b$'],
    ['$a$-$b$', '$a$-$b$'],
    [String.raw`\(\frac{1}{2}\)`, String.raw`$\frac{1}{2}$`],
    [String.raw`$$\sqrt{x^2+y^2}$$`, String.raw`$$\sqrt{x^2+y^2}$$`],
    ['\\[\nx^2 + y^2 = 1\n\\]', '$$ x^2 + y^2 = 1 $$'],
    ['$a\\ $', '$a\\ $'],
  ])('preserves valid math formula: %s', (input, expected) => {
    expect(prepareMathMarkdown(input)).toBe(expected);
  });

  test.each([
    ['$5 and $x$', String.raw`\$5 and $x$`],
    [String.raw`单价$5元，折扣为$\frac{1}{2}$`, String.raw`单价\$5元，折扣为$\frac{1}{2}$`],
    ['Cost $5 ($x$)', String.raw`Cost \$5 ($x$)`],
    ['$5+$x$', String.raw`\$5+$x$`],
  ])('escapes currency dollar outside valid inline math: %s', (input, expected) => {
    expect(prepareMathMarkdown(input)).toBe(expected);
  });

  test.each([
    [String.raw`- $\frac{1}{2}$`, String.raw`\- $\frac{1}{2}$`],
    ['1. $x^2$', String.raw`1\. $x^2$`],
    ['1) $x^2$', String.raw`1\) $x^2$`],
    ['# $x$', String.raw`\# $x$`],
    ['> $x$', String.raw`\> $x$`],
    ['+ $x$', String.raw`\+ $x$`],
    ['* $x$', String.raw`\* $x$`],
    ['a_1 = $x_1^2$', String.raw`a\_1 = $x_1^2$`],
    [String.raw`*not bold* and $\frac{1}{2}$`, String.raw`\*not bold\* and $\frac{1}{2}$`],
    ['`not code` and $x$', String.raw`\`not code\` and $x$`],
    ['[link](url) and $x$', String.raw`\[link\](url) and $x$`],
    ['~tilde~ and $x$', String.raw`\~tilde\~ and $x$`],
    ['a < b and $x$', String.raw`a \< b and $x$`],
  ])('escapes markdown syntax outside math: %s', (input, expected) => {
    expect(prepareMathMarkdown(input)).toBe(expected);
  });

  test('preserves newlines and escapes line-start markers on subsequent lines', () => {
    expect(prepareMathMarkdown('• 题干 = $\\frac{1}{2}$\n- 选项 = $-\\frac{1}{2}$')).toBe(
      String.raw`• 题干 = $\frac{1}{2}$` + '\n' + String.raw`\- 选项 = $-\frac{1}{2}$`,
    );
  });
});
