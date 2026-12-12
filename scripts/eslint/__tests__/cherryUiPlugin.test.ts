import path from 'node:path';

import { Linter } from 'eslint';

import eslintConfig from '../../../eslint.config';

const linter = new Linter({ cwd: path.resolve(__dirname, '../../..') });
const productFile = 'src/frontend/components/Field.tsx';

function violations(code: string, rule: string, filename = productFile) {
  const messages = linter.verify(code, eslintConfig, { filename });
  expect(messages.filter((message) => message.fatal)).toEqual([]);
  return messages.filter(({ ruleId }) => ruleId === rule);
}

describe('live motion preference imports', () => {
  it.each([
    ['packages/ui/src/components/example.tsx', 1],
    ['packages/ui/src/motion/tokens.ts', 1],
    ['packages/ui/src/motion-preferences.ts', 0],
    ['packages/ui/src/components/example.test.tsx', 0],
    ['packages/ui/src/__tests__/fixture.ts', 0],
    [productFile, 1],
  ] as const)('guards the startup snapshot in %s', (file, count) => {
    const code = "import { useReducedMotion as usePref } from 'react-native-reanimated';";
    expect(violations(code, 'no-restricted-imports', file)).toHaveLength(count);
  });
});

describe('cherry-ui/no-input-color-overrides', () => {
  const rule = 'cherry-ui/no-input-color-overrides';
  const input = "import { Input } from '@cherrystudio/ui/components'; ";

  describe.each(['components', 'shell'])('from @cherrystudio/ui/%s', (entry) => {
    it.each(['selectionColor', 'cursorColor', 'selectionHandleColor'])(
      'blocks %s on a bare field',
      (prop) => {
        const code = `import { Input } from '@cherrystudio/ui/${entry}'; <Input variant="bare" ${prop}={tint} />;`;
        expect(violations(code, rule)).toMatchObject([
          { severity: 2, message: expect.stringContaining(prop) },
        ]);
      },
    );
  });

  it.each([
    "import { Input as Field } from '@cherrystudio/ui/components'; <Field cursorColor={tint} />;",
    "import * as UI from '@cherrystudio/ui/components'; <UI.Input selectionColor={tint} />;",
    "import { Input } from '@cherrystudio/ui'; <Input selectionColor={tint} />;",
    input + 'const props = { selectionColor: tint }; <Input {...props} />;',
    input + '<Input {...{ selectionHandleColor: tint }} />;',
  ])('detects overrides through %s', (code) => {
    expect(violations(code, rule)).toHaveLength(1);
  });

  it.each([
    input + '<Input placeholderTextColor={tint} selection={range} />;',
    input + '<Canvas cursorColor={tint} />;',
    input + 'function Field({ Input }) { return <Input selectionColor={tint} />; }',
    "import { Input } from 'rich-text-editor'; <Input selectionColor={tint} />;",
    "import * as Editor from 'editor'; <Editor.Input cursorColor={tint} />;",
  ])('preserves other props and controls in %s', (code) => {
    expect(violations(code, rule)).toHaveLength(0);
  });

  it.each([
    'packages/ui/src/components/example.tsx',
    'src/frontend/__tests__/fixture.tsx',
    'src/app/example.test.tsx',
  ])('keeps %s outside the product rule', (filename) => {
    expect(violations(input + '<Input cursorColor={tint} />;', rule, filename)).toHaveLength(0);
  });
});

describe('cherry-motion/no-manual-press-scale', () => {
  const rule = 'cherry-motion/no-manual-press-scale';

  it.each([
    '<Pressable className="flex active:scale-95" />;',
    '<Button className={"active:scale-[0.97]"} />;',
    '<View className={`${base} active:scale-${amount}`} />;',
    '<View className={`${base} ${pressed ? "active:scale-90" : ""}`} />;',
    '<View className={cn(base, enabled && "active:scale-[0.98]")} />;',
    'cn({ "dark:active:scale-90": enabled });',
    'const classes = "active:scale-95"; <View className={classes} />;',
    '<Button contentClassName="active:scale-[0.9]" />;',
  ])('blocks class-based press feedback in %s', (code) => {
    expect(violations(code, rule)).toMatchObject([{ severity: 2, messageId: 'manualPressScale' }]);
  });

  it.each([
    '<View className="scale-95 hover:scale-105 active:opacity-80" />;',
    '<View className={`${base} scale-[0.97]`} />;',
    'cn("inactive:scale-95", active && "scale-100");',
    '<View accessibilityLabel="active:scale-95" />;',
  ])('allows unrelated classes and text in %s', (code) => {
    expect(violations(code, rule)).toHaveLength(0);
  });
});
