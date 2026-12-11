import { existsSync } from 'node:fs';
import path from 'node:path';

import { type Rule, RuleTester } from 'eslint';

const {
  rules,
}: { rules: Record<string, Rule.RuleModule> } = require('../eslint/cherryUiPlugin.cjs');
const {
  legacyUiAllowlist,
}: {
  legacyUiAllowlist: {
    directExpoHaptics: string[];
    imports: Record<string, string[]>;
    rules: Record<string, string[]>;
  };
} = require('../eslint/cherryUiConfig.cjs');

const root = path.resolve(__dirname, '../..');
const motionTokens = path.join(root, 'packages/ui/src/motion.ts');
const tester = new RuleTester({
  languageOptions: { parserOptions: { ecmaFeatures: { jsx: true } } },
});

const hardcodedMotion =
  "[cherry-motion] Hardcoded motion config -> Use shared tokens (spring.*, duration.*, easing.*, pressMotion) from '@cherrystudio/ui/motion' -> See DESIGN.md#motion.";
tester.run('no-inline-motion-config', rules['no-inline-motion-config'], {
  valid: [
    'withSpring(target, spring.tactile);',
    'withSpring(target, { ...spring.tactile, damping: spring.morph.damping });',
    'withTiming(target, { duration: duration.fast, easing: easing.settle });',
    'withTiming(target, { duration: 0 });',
    { filename: motionTokens, code: 'withSpring(target, { stiffness: 200 });' },
  ],
  invalid: [
    ...['stiffness', 'damping', 'dampingRatio', 'mass'].map((key) => ({
      code: `withSpring(target, { ...spring.tactile, ${key}: 20 });`,
      errors: [hardcodedMotion],
    })),
    { code: "withTiming(target, { 'duration': 180 });", errors: [hardcodedMotion] },
  ],
});

const missingReduceMotion =
  "[cherry-motion] Animation file lacks Reduce Motion handling -> Use useLiveReducedMotion / useAmbientMotion from '@cherrystudio/ui/motion-preferences', ReduceMotion, or a caller-passed reducedMotion boolean -> See DESIGN.md#motion.";
tester.run('require-reduce-motion', rules['require-reduce-motion'], {
  valid: [
    'const animation = withSpring;',
    ...[
      'useReducedMotion',
      'useLiveReducedMotion',
      'useAmbientMotion',
      'useButtonReducedMotion',
    ].map(
      (hook) =>
        `const animation = reduced ? target : withSpring(target); const reduced = ${hook}();`,
    ),
    'function useGesture(reducedMotion) { return reducedMotion ? 0 : withTiming(1); }',
    'withTiming(target, { reduceMotion: ReduceMotion.System });',
    { filename: motionTokens, code: 'withSpring(target);' },
    { filename: 'src/ui/__tests__/fixture.js', code: 'withSpring(target);' },
    { filename: 'src/ui/fixture.test.tsx', code: 'withTiming(target);' },
  ],
  invalid: [
    { code: 'withSpring(target); withTiming(target);', errors: [missingReduceMotion] },
    { code: 'withRepeat(animation, -1);', errors: [missingReduceMotion] },
    { code: "withTiming(target); const name = 'useReducedMotion';", errors: [missingReduceMotion] },
    {
      code: "import { useReducedMotion } from 'react-native-reanimated'; withTiming(target);",
      errors: [missingReduceMotion],
    },
    {
      code: 'function useGesture({ reducedMotion }) { withTiming(target); }',
      errors: [missingReduceMotion],
    },
  ],
});

const animatedLayout = (prop: string) =>
  `[cherry-motion] Animating layout property "${prop}" in useAnimatedStyle triggers per-frame Yoga relayout -> Prefer transform/opacity, or DisclosureContent from '@cherrystudio/ui/components' for collapsible height -> See DESIGN.md#implementation-guardrails.`;
tester.run('no-layout-animated-style', rules['no-layout-animated-style'], {
  valid: [
    'const style = { height: 12, gap: 8 };',
    'useAnimatedStyle(() => ({ rowGap: 8, top: -4, opacity: alpha.value }));',
    'useAnimatedStyle(() => ({ transform: [{ translateY: y.value }], opacity: alpha.value }));',
    'useAnimatedStyle(() => { function measure() { return { height: 12 }; } return { opacity: measure().height }; });',
  ],
  invalid: [
    {
      code: 'useAnimatedStyle(() => ({ width, opacity: 1, marginHorizontal: distance.value }));',
      errors: [animatedLayout('width'), animatedLayout('marginHorizontal')],
    },
    {
      code: "useAnimatedStyle(function () { if (active) return { 'rowGap': gap.value }; return { bottom: y.value }; });",
      errors: [animatedLayout('rowGap'), animatedLayout('bottom')],
    },
  ],
});

const dependencies =
  '[cherry-reanimated] Explicit dependency array is ignored on native and logs Metro warnings -> Remove the dependency array argument -> See DESIGN.md#implementation-guardrails.';
tester.run('no-native-deps-array', rules['no-native-deps-array'], {
  valid: [
    'useAnimatedStyle(() => ({ opacity: alpha.value }));',
    'useDerivedValue(() => progress.value, undefined);',
    'useAnimatedReaction(prepare, react);',
  ],
  invalid: [
    { code: 'useAnimatedStyle(() => ({ opacity }), [opacity]);', errors: [dependencies] },
    { code: 'useDerivedValue(() => progress.value, []);', errors: [dependencies] },
    { code: 'useAnimatedReaction(prepare, react, deps);', errors: [dependencies] },
  ],
});

const pressIn =
  "[cherry-haptics] Do not trigger haptics inside onPressIn (scroll cancellation misfires) -> Trigger on commit/detent (onPress/onChange) via '@cherrystudio/ui/haptics' -> See DESIGN.md#haptics.";
tester.run('no-press-in-trigger', rules['no-press-in-trigger'], {
  valid: [
    '<Button onPressIn={() => scale.set(0.97)} onPress={() => haptics.light()} />;',
    "<Slider onChange={() => triggerHaptic('selection')} />;",
  ],
  invalid: [
    { code: '<Button onPressIn={() => haptics.light()} />;', errors: [pressIn] },
    {
      code: "<Button onPressIn={async () => { await triggerHaptic('light'); }} />;",
      errors: [pressIn],
    },
  ],
});

const borderRadius =
  '[cherry-ui] Numeric borderRadius literal -> Use Uniwind token radius classes (rounded-sm..rounded-4xl, rounded-full) or useResolveClassNames(...) for style-object APIs -> See DESIGN.md#shape-and-spacing.';
tester.run('no-numeric-border-radius', rules['no-numeric-border-radius'], {
  valid: [
    'const style = { borderRadius: 0, borderTopLeftRadius: 9999, borderBottomLeftRadius: radius };',
    '<View className="rounded-full" />;',
  ],
  invalid: [
    ...[
      'borderRadius',
      'borderTopLeftRadius',
      'borderTopRightRadius',
      'borderBottomLeftRadius',
      'borderBottomRightRadius',
    ].map((prop) => ({ code: `<View style={{ '${prop}': 8 }} />;`, errors: [borderRadius] })),
  ],
});

const fontWeight =
  '[cherry-ui] Numeric fontWeight literal -> Use Uniwind font-normal (400), font-medium (500), or font-semibold (600) -> See DESIGN.md#typography.';
tester.run('no-numeric-font-weight', rules['no-numeric-font-weight'], {
  valid: [
    "const style = { fontWeight: 'normal' };",
    'const style = { fontWeight: regularWeight };',
    'const style = { fontWeight: 300 };',
    '<Text className="font-semibold" />;',
  ],
  invalid: [
    ...['400', '500', '600', '700', '800', '900'].map((weight) => ({
      code: `const style = { fontWeight: '${weight}' };`,
      errors: [fontWeight],
    })),
    { code: 'const style = { fontWeight: 650 };', errors: [fontWeight] },
  ],
});

tester.run('no-identical-ternary-style', rules['no-identical-ternary-style'], {
  valid: [
    "active ? 'text-foreground' : 'text-muted-foreground';",
    'active ? 1 : 1;',
    "active ? 'text-foreground' : fallback;",
  ],
  invalid: [
    {
      code: `<Text className={active ? 'text-foreground' : "text-foreground"} />;`,
      errors: [
        '[cherry-ui] Identical ternary string branches -> Remove the dead branch or make the two states distinct -> See DESIGN.md#rejected.',
      ],
    },
  ],
});

it('keeps legacy UI allowlists on existing files', () => {
  const files = [
    ...legacyUiAllowlist.directExpoHaptics,
    ...Object.values(legacyUiAllowlist.imports).flat(),
    ...Object.values(legacyUiAllowlist.rules).flat(),
  ];
  expect(files.filter((file) => !existsSync(path.join(root, file)))).toEqual([]);
});
