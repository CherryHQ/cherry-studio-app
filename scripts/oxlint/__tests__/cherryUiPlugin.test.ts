import { type LintDiagnostic, lintFilesInWaves, lintSingleFile } from '../testHarness';

const productFile = 'src/frontend/components/Field.tsx';

const motionPreferenceCases: ReadonlyArray<readonly [string, number]> = [
  ['packages/ui/src/components/example.tsx', 1],
  ['packages/ui/src/motion/tokens.ts', 1],
  ['packages/ui/src/motion-preferences.ts', 0],
  ['packages/ui/src/components/example.test.tsx', 0],
  ['packages/ui/src/__tests__/fixture.ts', 0],
  [productFile, 1],
];

const input = "import { Input } from '@cherrystudio/ui/components'; ";

const inputColorBlocked = [
  "import { Input as Field } from '@cherrystudio/ui/components'; <Field cursorColor={tint} />;",
  "import * as UI from '@cherrystudio/ui/components'; <UI.Input selectionColor={tint} />;",
  "import { Input } from '@cherrystudio/ui'; <Input selectionColor={tint} />;",
  input + 'const props = { selectionColor: tint }; <Input {...props} />;',
  input + '<Input {...{ selectionHandleColor: tint }} />;',
];

const inputColorAllowed = [
  input + '<Input placeholderTextColor={tint} selection={range} />;',
  input + '<Canvas cursorColor={tint} />;',
  input + 'function Field({ Input }) { return <Input selectionColor={tint} />; }',
  "import { Input } from 'rich-text-editor'; <Input selectionColor={tint} />;",
  "import * as Editor from 'editor'; <Editor.Input cursorColor={tint} />;",
];

const inputColorOutsideScope = [
  'packages/ui/src/components/example.tsx',
  'src/frontend/__tests__/fixture.tsx',
  'src/app/example.test.tsx',
];

const pressScaleBlocked = [
  '<Pressable className="flex active:scale-95" />;',
  '<Button className={"active:scale-[0.97]"} />;',
  '<View className={`${base} active:scale-${amount}`} />;',
  '<View className={`${base} ${pressed ? "active:scale-90" : ""}`} />;',
  '<View className={cn(base, enabled && "active:scale-[0.98]")} />;',
  'cn({ "dark:active:scale-90": enabled });',
  'const classes = "active:scale-95"; <View className={classes} />;',
  '<Button contentClassName="active:scale-[0.9]" />;',
];

const pressScaleAllowed = [
  '<View className="scale-95 hover:scale-105 active:opacity-80" />;',
  '<View className={`${base} scale-[0.97]`} />;',
  'cn("inactive:scale-95", active && "scale-100");',
  '<View accessibilityLabel="active:scale-95" />;',
];

const uiFile = 'packages/ui/src/components/example.tsx';

const squarePressBlocked = [
  '<Pressable className="px-4 py-3 active:bg-secondary" />;',
  '<Pressable className="android:active:bg-secondary" />;',
  '<Pressable className="rounded-none px-4 active:bg-secondary-active" />;',
  '<Pressable className="rounded-t-xl px-4 active:bg-secondary" />;',
  '<Pressable className="rounded-[0px] px-4 active:bg-secondary" />;',
  '<Pressable className="active:rounded-none rounded-xl active:bg-secondary" />;',
  '<Pressable className="rounded-xl dark:rounded-none active:bg-secondary" />;',
  '<Pressable className="rounded-xl light:rounded-none active:bg-secondary" />;',
  '<Pressable className="rounded-xl dark:active:rounded-none active:bg-secondary" />;',
  '<Pressable className="active:rounded-xl dark:rounded-none active:bg-secondary" />;',
  '<Pressable className="rounded-t-none active:rounded-xl active:bg-secondary" />;',
  '<Pressable className={cn("rounded-t-xl rounded-b-xl", "rounded-none", "active:bg-secondary")} />;',
  '<Pressable className={cn(hasRadius && "rounded-xl", "active:bg-secondary")} />;',
  '<Pressable className={cn(isPill && "rounded-full", !isPill && "active:bg-secondary")} />;',
  '<View className={cn("px-4 py-3", pressed && "bg-secondary")} />;',
  '<View className={cn(pressed !== false && "bg-secondary")} />;',
  '<View className={cn("px-4 py-3", pressed && !disabled && "bg-secondary")} />;',
  '<View className={disabled || !pressed ? "" : "bg-secondary"} />;',
  '<View className={cn(selected && "rounded-full", !disabled && (pressed || selected) && "bg-secondary")} />;',
  '<View className={cn("active:rounded-xl", pressed && "bg-secondary")} />;',
  '<View className={pressed ? "bg-secondary" : "rounded-xl"} />;',
  '<View className={`${pressed ? "bg-foreground/5" : ""} px-4`} />;',
  '<View>{pressed ? <View className="absolute inset-x-0 bg-sidebar-accent" /> : null}</View>;',
  '<Pressable className={cn({ "active:bg-secondary": enabled })} />;',
  '<View className={cn({ "bg-secondary": pressed })} />;',
  '<View className={cn("rounded-xl", { "rounded-none": flat, "bg-secondary": pressed })} />;',
  '<View className={cn(variant === "pill" && !disabled && "rounded-full", pressed && variant === "pill" && "bg-secondary")} />;',
  'const spec = { itemRadiusClassName: "rounded-none" }; <Pressable className={cn(spec.itemRadiusClassName, "active:bg-secondary")} />;',
  'const spec = { itemRadiusClassName: "rounded-xl", ...(flat && { itemRadiusClassName: "rounded-none" }) }; <Pressable className={cn(spec.itemRadiusClassName, "active:bg-secondary")} />;',
  'const flatSpec = { itemRadiusClassName: "rounded-none" }; const spec = { itemRadiusClassName: "rounded-xl", ...(flat ? flatSpec : {}) }; <Pressable className={cn(spec.itemRadiusClassName, "active:bg-secondary")} />;',
  '<Pressable className={cn(pressSurface.card.itemRadiusClassName, "active:bg-secondary")} />;',
  '<Pressable className={cn(unknownSpec.itemRadiusClassName, "active:bg-secondary")} />;',
];

const squarePressAllowed = [
  '<Pressable className="rounded-2xl border-continuous px-3 py-2 active:bg-secondary-active" />;',
  '<Pressable className="rounded-t-xl rounded-b-xl active:bg-secondary" />;',
  '<Pressable className="dark:rounded-xl dark:active:bg-secondary" />;',
  '<Pressable className="android:rounded-xl android:active:bg-secondary" />;',
  '<Pressable className={cn("rounded-t-none", "rounded-xl", "active:bg-secondary")} />;',
  '<View>{pressed ? <View className="absolute inset-x-0 inset-y-0.5 rounded-xl bg-sidebar-accent" /> : null}</View>;',
  '<Pressable className={cn(variant === "pill" && "rounded-full", variant === "pill" && "active:bg-secondary/60")} />;',
  '<View className={cn(variant === "pill" && "rounded-full", pressed && variant === "pill" && "bg-secondary")} />;',
  '<View className={cn(variant === "pill" && "rounded-full", pressed && variant === "pill" && !disabled && "bg-secondary")} />;',
  '<View className={pressed ? "bg-secondary rounded-xl" : "rounded-none"} />;',
  '<View className={cn("rounded-xl", { "bg-secondary": pressed })} />;',
  '<View className={cn("rounded-xl", pressed && !disabled && "bg-secondary")} />;',
  '<View className={cn(!pressed && selected && "bg-secondary")} />;',
  'import { pressSurface } from "../../utils/press-surface"; <View className={cn("px-2.5 py-2.5", pressSurface.card.itemRadiusClassName, pressed && "bg-secondary")} />;',
  'import { pressSurface } from "../../utils/press-surface"; const surfaceSpec = surface === "card" ? pressSurface.card : pressSurface.list; <View className={cn(surfaceSpec.itemRadiusClassName, pressed && "bg-secondary")} />;',
  '<Pressable className="px-4 py-3 active:opacity-60" />;',
  'const base = "rounded-full px-3"; <Pressable className={cn(base, !disabled && "active:bg-secondary-active")} />;',
];

const caseKey = (filePath: string, source: string) => `${filePath}\0${source}`;
let cached = new Map<string, LintDiagnostic[]>();

beforeAll(() => {
  const unique = new Map<string, { id: string; filePath: string; source: string }>();
  const add = (filePath: string, source: string) => {
    const id = caseKey(filePath, source);
    if (!unique.has(id)) unique.set(id, { id, filePath, source });
  };
  const motionCode = "import { useReducedMotion as usePref } from 'react-native-reanimated';";
  for (const [file] of motionPreferenceCases) add(file, motionCode);
  for (const entry of ['components', 'shell']) {
    for (const prop of ['selectionColor', 'cursorColor', 'selectionHandleColor']) {
      add(
        productFile,
        `import { Input } from '@cherrystudio/ui/${entry}'; <Input variant="bare" ${prop}={tint} />;`,
      );
    }
  }
  for (const code of inputColorBlocked) add(productFile, code);
  for (const code of inputColorAllowed) add(productFile, code);
  for (const file of inputColorOutsideScope) add(file, input + '<Input cursorColor={tint} />;');
  for (const code of pressScaleBlocked) add(productFile, code);
  for (const code of pressScaleAllowed) add(productFile, code);
  for (const code of squarePressBlocked) add(uiFile, code);
  for (const code of squarePressAllowed) add(uiFile, code);

  cached = lintFilesInWaves([...unique.values()]);
});

function violations(code: string, rule: string, filename = productFile): LintDiagnostic[] {
  const messages = cached.get(caseKey(filename, code)) ?? lintSingleFile(filename, code);
  return messages.filter(({ ruleId }) => ruleId === rule);
}

describe('live motion preference imports', () => {
  it.each(motionPreferenceCases)('guards the startup snapshot in %s', (file, count) => {
    const code = "import { useReducedMotion as usePref } from 'react-native-reanimated';";
    expect(violations(code, 'no-restricted-imports', file)).toHaveLength(count);
  });
});

describe('cherry-ui/no-input-color-overrides', () => {
  const rule = 'cherry-ui/no-input-color-overrides';

  describe.each(['components', 'shell'])('from @cherrystudio/ui/%s', (entry) => {
    it.each(['selectionColor', 'cursorColor', 'selectionHandleColor'])(
      'blocks %s on a bare field',
      (prop) => {
        const code = `import { Input } from '@cherrystudio/ui/${entry}'; <Input variant="bare" ${prop}={tint} />;`;
        expect(violations(code, rule)).toMatchObject([
          { severity: 'error', message: expect.stringContaining(prop) },
        ]);
      },
    );
  });

  it.each(inputColorBlocked)('detects overrides through %s', (code) => {
    expect(violations(code, rule)).toHaveLength(1);
  });

  it.each(inputColorAllowed)('preserves other props and controls in %s', (code) => {
    expect(violations(code, rule)).toHaveLength(0);
  });

  it.each(inputColorOutsideScope)('keeps %s outside the product rule', (filename) => {
    expect(violations(input + '<Input cursorColor={tint} />;', rule, filename)).toHaveLength(0);
  });
});

describe('cherry-motion/no-manual-press-scale', () => {
  const rule = 'cherry-motion/no-manual-press-scale';

  it.each(pressScaleBlocked)('blocks class-based press feedback in %s', (code) => {
    expect(violations(code, rule)).toMatchObject([
      {
        severity: 'error',
        message: expect.stringContaining(
          '[cherry-motion] Avoid hand-wiring Pressable press-scale animations',
        ),
      },
    ]);
  });

  it.each(pressScaleAllowed)('allows unrelated classes and text in %s', (code) => {
    expect(violations(code, rule)).toHaveLength(0);
  });
});

describe('cherry-ui/no-square-press-background', () => {
  const rule = 'cherry-ui/no-square-press-background';

  it.each(squarePressBlocked)('blocks square-cornered pressed background in %s', (code) => {
    expect(violations(code, rule, uiFile)).toMatchObject([
      {
        severity: 'error',
        message: expect.stringContaining('must not use square corners'),
      },
    ]);
  });

  it.each(squarePressAllowed)('allows rounded or opacity press feedback in %s', (code) => {
    expect(violations(code, rule, uiFile)).toHaveLength(0);
  });
});
