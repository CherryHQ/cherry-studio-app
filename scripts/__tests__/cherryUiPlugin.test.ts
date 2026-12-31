import { readFileSync } from 'node:fs';
import path from 'node:path';

import { rules } from '../oxlint/cherryUiPlugin.cjs';
import {
  createOxlintRuleTester,
  type LintDiagnostic,
  lintFilesInWaves,
  lintSingleFile,
} from '../oxlint/testHarness';

const root = path.resolve(__dirname, '../..');
const pluginDir = path.join(root, 'scripts/oxlint/plugins');
const motionTokens = path.join(root, 'packages/ui/src/motion/tokens.ts');

const motionTester = createOxlintRuleTester(
  'cherry-motion',
  path.join(pluginDir, 'cherry-motion.cjs'),
);
const reanimatedTester = createOxlintRuleTester(
  'cherry-reanimated',
  path.join(pluginDir, 'cherry-reanimated.cjs'),
);
const hapticsTester = createOxlintRuleTester(
  'cherry-haptics',
  path.join(pluginDir, 'cherry-haptics.cjs'),
);
const uiTester = createOxlintRuleTester('cherry-ui', path.join(pluginDir, 'cherry-ui.cjs'));

const animations = "import { withTiming, withSpring } from 'react-native-reanimated'; ";
const hardcodedMotion =
  '[cherry-motion] Hardcoded motion config -> Use shared tokens (spring.*, duration.*, easing.*, pressMotion) from packages/ui/src/motion/tokens inside packages/ui, or CherryUI motion components in product code -> See DESIGN.md#motion.';
motionTester.run('no-inline-motion-config', rules['no-inline-motion-config'], {
  valid: [
    animations + 'withSpring(target, spring.tactile);',
    animations + 'withSpring(target, { ...spring.tactile, damping: spring.morph.damping });',
    animations + 'const config = { duration: duration.fast }; withTiming(target, config);',
    animations + 'withTiming(target, { duration: 0 });',
    animations + 'let config = { duration: 180 }; config = spring.tactile; withSpring(1, config);',
    animations + 'function demo(withTiming) { withTiming(1, { duration: 180 }); }',
    "import { withTiming } from 'other'; withTiming(1, { duration: 180 });",
    { filename: motionTokens, code: animations + 'withSpring(target, { stiffness: 200 });' },
  ],
  invalid: [
    ...['stiffness', 'damping', 'dampingRatio', 'mass', 'duration'].map((key) => ({
      code: animations + `withSpring(target, { ...spring.tactile, ${key}: 20 });`,
      errors: [hardcodedMotion],
    })),
    { code: animations + "withTiming(target, { 'duration': 180 });", errors: [hardcodedMotion] },
    {
      code: animations + 'withSpring(target, { duration: 180 as const });',
      errors: [hardcodedMotion],
    },
    {
      code:
        animations +
        'const config = { duration: 180 }; withTiming(1, config); withTiming(0, config);',
      errors: [hardcodedMotion],
    },
    {
      code: "import { withSpring as spring } from 'react-native-reanimated'; const config = { duration: 180 } as const; spring(1, config);",
      errors: [hardcodedMotion],
    },
    {
      code: "import * as R from 'react-native-reanimated'; R.withTiming(1, { duration: 180 });",
      errors: [hardcodedMotion],
    },
  ],
});

const missingReduceMotion =
  "[cherry-motion] No Reduce Motion preference handling found for this animation -> Use useLiveReducedMotion / useAmbientMotion from '@cherrystudio/ui/motion-preferences', ReduceMotion.System, or a caller-passed reducedMotion boolean -> See DESIGN.md#motion.";
motionTester.run('require-reduce-motion', rules['require-reduce-motion'], {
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
    'const config = { reduceMotion: ReduceMotion.System } as const; function animate() { withTiming(1, config); }',
    'function Button(props) { return props.reducedMotion ? 1 : withTiming(1, { reduceMotion: ReduceMotion.Never }); }',
    'function Button() { const reduced = useLiveReducedMotion(); return () => reduced ? 0 : withSpring(1); }',
    "import { useLiveReducedMotion as usePref } from '@cherrystudio/ui/motion-preferences'; function Card() { return usePref() ? 1 : withTiming(1); }",
    'function Phrase({ still }) { if (still) return 1; return withTiming(1); }',
    'withRepeat(animation, -1, false, undefined, ReduceMotion.System);',
    'const enter = () => withTiming(1); function Card() { const reduced = useLiveReducedMotion(); return <View entering={reduced ? undefined : enter} />; }',
    { filename: motionTokens, code: 'withSpring(target);' },
    { filename: 'src/ui/__tests__/fixture.js', code: 'withSpring(target);' },
    { filename: 'src/ui/fixture.test.tsx', code: 'withTiming(target);' },
  ],
  invalid: [
    { code: 'withSpring(target); withTiming(target);', errors: [missingReduceMotion] },
    { code: 'withRepeat(animation, -1);', errors: [missingReduceMotion] },
    { code: 'withTiming(1, { reduceMotion: ReduceMotion.Never });', errors: [missingReduceMotion] },
    {
      code: 'const reducedMotion = ReduceMotion.Never; withTiming(1, { reduceMotion: reducedMotion });',
      errors: [missingReduceMotion],
    },
    {
      code: 'withTiming(1, { reduceMotion: ReduceMotion.System }); withSpring(1);',
      errors: [missingReduceMotion],
    },
    {
      code: 'const enter = () => withTiming(1); function Card() { useLiveReducedMotion(); return <View entering={enabled ? enter : undefined} />; }',
      errors: [missingReduceMotion],
    },
    {
      code: 'const config = { reduceMotion: ReduceMotion.Never }; function animate() { return withSpring(1, config); }',
      errors: [missingReduceMotion],
    },
    {
      code: 'function Good() { useLiveReducedMotion(); withTiming(1); } function Bad() { withSpring(1); }',
      errors: [missingReduceMotion],
    },
    {
      code: 'const config = { reduceMotion: ReduceMotion.System }; const good = () => withTiming(1, config); const bad = () => withTiming(1);',
      errors: [missingReduceMotion],
    },
    {
      code: 'function Card() { function unrelated() { useAmbientMotion(); } return withTiming(1); }',
      errors: [missingReduceMotion],
    },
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
motionTester.run('no-layout-animated-style', rules['no-layout-animated-style'], {
  valid: [
    'const style = { height: 12, gap: 8 };',
    'useAnimatedStyle(() => ({ rowGap: 8, top: -4, opacity: alpha.value }));',
    'useAnimatedStyle(() => ({ transform: [{ translateY: y.value }], opacity: alpha.value }));',
    'useAnimatedStyle(() => { function measure() { return { height: y.value }; } return { opacity: measure().height }; });',
    "const fixedWidth = 48; const limit = '100%' as const; useAnimatedStyle(() => ({ width: fixedWidth, maxHeight: limit, opacity: opacity.get() }));",
    'useAnimatedStyle(() => ({ shadowOffset: { width: x.get(), height: y.get() } }));',
    "import { useAnimatedStyle } from 'other'; useAnimatedStyle(() => ({ height: y.get() }));",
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
    {
      code: 'useAnimatedStyle(() => active ? { height: progress.get() } : { height: 0 });',
      errors: [animatedLayout('height')],
    },
    {
      code: 'useAnimatedStyle(() => { const style = { minHeight: y.get() }; return active ? style : ready ? { maxHeight: y.value } : { flexBasis: z.get() }; });',
      errors: [
        animatedLayout('minHeight'),
        animatedLayout('maxHeight'),
        animatedLayout('flexBasis'),
      ],
    },
    {
      code: 'const width = 48; useAnimatedStyle(() => { const width = x.get(); return { width, ...(active && { minWidth: x.value, maxWidth: max }) }; });',
      errors: [animatedLayout('width'), animatedLayout('minWidth'), animatedLayout('maxWidth')],
    },
    {
      code: 'let width = 48; useAnimatedStyle(() => ({ width }));',
      errors: [animatedLayout('width')],
    },
    {
      code: "import { useAnimatedStyle as style } from 'react-native-reanimated'; style(() => ({ marginStart: x.get(), paddingEnd: y.value }));",
      errors: [animatedLayout('marginStart'), animatedLayout('paddingEnd')],
    },
  ],
});

const hooks =
  "import { useAnimatedStyle, useAnimatedReaction, useDerivedValue } from 'react-native-reanimated'; ";
const pressableImport = "import { Pressable } from 'react-native';";
const pressAnimations =
  "import { useAnimatedStyle, useSharedValue, withSpring, withTiming } from 'react-native-reanimated';";
const manualScale = 'scale.set(withTiming(pressMotion.subtleScale, pressMotion.pressIn))';
const pressHook = `function useCardPress() {
  const shrink = useCallback(() => pressScale.set(withTiming(0.98)), []);
  return { shrink, track: () => trackPress() };
}`;
const manualPressScaleRule = 'cherry-motion/no-manual-press-scale';
motionTester.run(manualPressScaleRule, rules['no-manual-press-scale'], {
  valid: [
    ...[
      '<Pressable onPress={() => submit()} />;',
      '<Pressable onPressIn={() => onPressedChange?.(true)} onPressOut={() => onPressedChange?.(false)} />;',
      'const handleTrack = () => track(); <Pressable onPressIn={handleTrack} />;',
      'const wash = useCallback(() => opacity.set(withTiming(1, config)), []); <Pressable onPressIn={wash} />;',
      '<Pressable onPressIn={() => { scale.set(0.98); }} onPressOut={() => { scale.value = 1; }} />;',
      `<Pressable onPress={() => ${manualScale}} />;`,
      `function Card({ Pressable }) { return <Pressable onPressIn={() => ${manualScale}} />; }`,
      `const AnimatedPressable = Animated.createAnimatedComponent(View); <AnimatedPressable onPressIn={() => ${manualScale}} />;`,
      `const track = () => ${manualScale}; function Row({ track }) { return <Pressable onPressIn={track} />; }`,
      `let handle = () => ${manualScale}; handle = track; <Pressable onPressIn={handle} />;`,
      '<Pressable onPressIn={() => opacity.set(withTiming(1, config.pressMotion))} />;',
      `${pressAnimations}
        const opacity = useSharedValue(1);
        const style = useAnimatedStyle(() => ({ opacity: opacity.value }));
        <Pressable style={style} onPressIn={() => { opacity.value = withTiming(0.6); }}
          onPressOut={() => opacity.set(withSpring(1, pressMotion.pressOut))} />;`,
      `${pressAnimations}
        const scale = useSharedValue(1);
        const zoom = useSharedValue(1);
        const style = useAnimatedStyle(() => ({ opacity: scale.get(), transform: [{ scale: zoom.value }] }));
        <Pressable style={style} onPressIn={() => scale.set(withTiming(0.6, pressMotion.pressIn))} />;`,
      `${pressAnimations}
        const zoom = useSharedValue(1);
        const style = useAnimatedStyle(() => ({ transform: [{ scale: zoom.value }] }));
        function Card() {
          const zoom = useSharedValue(1);
          return <Pressable style={style} onPressIn={() => { zoom.value = withTiming(0.6); }} />;
        }`,
      `${pressAnimations}
        function Card(withTiming) {
          const scale = useSharedValue(1);
          return <Pressable style={{ transform: [{ scale: scale.value }] }}
            onPressIn={() => { scale.value = withTiming(0.96); }} />;
        }`,
      `import { useAnimatedStyle } from 'other';
        import { useSharedValue, withTiming } from 'react-native-reanimated';
        const zoom = useSharedValue(1);
        const style = useAnimatedStyle(() => ({ transform: [{ scale: zoom.value }] }));
        <Pressable style={style} onPressIn={() => { zoom.value = withTiming(0.96); }} />;`,
      `<Pressable onPressIn={() => { const shrink = () => ${manualScale}; track(); }} />;`,
      `${pressHook} const { track } = useCardPress(); <Pressable onPressIn={track} />;`,
      "import { useTactilePress } from '@cherrystudio/ui/components'; const press = useTactilePress(); <Pressable onPressIn={press.handlePressIn} />;",
    ].map((body) => `${pressableImport}\n${body}`),
    `import { Pressable } from './custom'; <Pressable onPressIn={() => ${manualScale}} />;`,
  ],
  invalid: [
    `${pressableImport} <Pressable onPressIn={() => ${manualScale}} />;`,
    `${pressableImport}
      const AnimatedPressable = Animated.createAnimatedComponent(Pressable);
      const handlePressIn = useCallback(() => { pressScale.value = withSpring(0.98); }, []);
      <AnimatedPressable onPressIn={handlePressIn} />;`,
    `import { Pressable as Surface } from 'react-native-gesture-handler';
      function reset() { scale.set(withSpring(1, pressMotion.pressOut)); }
      <Surface onPressOut={() => reset()} />;`,
    `${pressableImport} ${pressAnimations}
      const progress = useSharedValue(1);
      function release() { progress.set(withSpring(1, pressMotion.pressOut)); }
      <Pressable onPressOut={release} style={{ transform: [{ scaleY: progress.get() }] }} />;`,
    `${pressableImport} ${pressAnimations}
      const zoom = useSharedValue(1);
      const style = useAnimatedStyle(() => ({ transform: [{ scale: zoom.value }] }));
      <Pressable style={style} onPressIn={() => { zoom.value = withTiming(0.96); }} />;`,
    `${pressableImport}
      import { withTiming as wt, useSharedValue as sv, useAnimatedStyle as as } from 'react-native-reanimated';
      const zoom = sv(1);
      const style = as(() => ({ transform: [{ scale: zoom.value }] }));
      <Pressable style={style} onPressIn={() => { zoom.value = wt(0.96); }} />;`,
    `${pressableImport}
      import * as R from 'react-native-reanimated';
      const Surface = R.createAnimatedComponent(Pressable);
      const cardScale = R.useSharedValue(1);
      const style = R.useAnimatedStyle(() => {
        const scaleX = cardScale.get();
        return { transform: [{ scaleX }] };
      });
      const release = useCallback(() => cardScale.set(R.withSpring(1)), []);
      <Surface onPressOut={release} style={style} />;`,
    `${pressableImport}
      import { useSharedValue as sv, withSpring as ws } from 'react-native-reanimated';
      const zoom = sv(1);
      const style = { transform: [{ scale: zoom.value }] };
      <Pressable style={style} onPressOut={() => zoom.set(ws(1))} />;`,
    `${pressableImport} ${pressAnimations}
      <Pressable onPressIn={() => setStyle({ transform: [{ scale: withTiming(0.96) }] })} />;`,
    `${pressableImport} ${pressHook} const press = useCardPress(); <Pressable onPressIn={press.shrink} />;`,
    `${pressableImport} ${pressHook} const shrink = useCardPress().shrink; <Pressable onPressIn={() => shrink()} />;`,
    `${pressableImport} ${pressHook} const { shrink: pressIn } = useCardPress(); <Pressable onPressIn={pressIn} />;`,
  ].map((code) => ({ code, errors: [{ messageId: 'manualPressScale' }] })),
});

const dependencies =
  '[cherry-reanimated] Explicit dependency array is ignored on native and logs Metro warnings -> Remove the dependency array argument -> See DESIGN.md#implementation-guardrails.';
reanimatedTester.run('no-native-deps-array', rules['no-native-deps-array'], {
  valid: [
    hooks + 'useAnimatedStyle(() => ({ opacity: alpha.value }));',
    hooks + 'useAnimatedStyle(fn, null);',
    hooks + 'useDerivedValue(() => progress.value, undefined);',
    hooks + 'useAnimatedReaction(prepare, react);',
    hooks + 'function demo(useAnimatedStyle) { useAnimatedStyle(fn, []); }',
    "import { useAnimatedStyle } from 'other'; useAnimatedStyle(fn, []);",
    'function useDerivedValue() {} useDerivedValue(fn, []);',
  ],
  invalid: [
    { code: hooks + 'useAnimatedStyle(() => ({ opacity }), [opacity]);', errors: [dependencies] },
    { code: hooks + 'useDerivedValue(() => progress.value, []);', errors: [dependencies] },
    { code: hooks + 'useAnimatedReaction(prepare, react, deps);', errors: [dependencies] },
    { code: hooks + 'useAnimatedReaction(prepare, react, null);', errors: [dependencies] },
    { code: hooks + 'useDerivedValue(fn, null);', errors: [dependencies] },
    {
      code: "import { useAnimatedStyle as style } from 'react-native-reanimated'; style(fn, []);",
      errors: [dependencies],
    },
    {
      code: "import * as R from 'react-native-reanimated'; R.useAnimatedReaction(prepare, react, []);",
      errors: [dependencies],
    },
  ],
});

const hapticsImport = "import { haptics, triggerHaptic } from '@cherrystudio/ui/haptics'; ";
const pressIn =
  "[cherry-haptics] Do not trigger haptics inside onPressIn (scroll cancellation misfires) -> Trigger on commit/detent (onPress/onChange) via '@cherrystudio/ui/haptics' -> See DESIGN.md#haptics.";
hapticsTester.run('no-press-in-trigger', rules['no-press-in-trigger'], {
  valid: [
    hapticsImport + '<Button onPressIn={() => scale.set(0.97)} onPress={() => haptics.light()} />;',
    hapticsImport + "<Slider onChange={() => triggerHaptic('selection')} />;",
    hapticsImport + 'function Button(haptics) { return <View onPressIn={haptics.selection} />; }',
    hapticsImport +
      'const handler = () => { const later = () => haptics.light(); }; <View onPressIn={handler} />;',
    "import { haptics, triggerHaptic } from 'other'; <View onPressIn={() => haptics.light()} />; <View onPressIn={triggerHaptic} />;",
    'const handlePressIn = () => scale.set(1); <View onPressIn={handlePressIn} />;',
  ],
  invalid: [
    ...[
      '<Button onPressIn={() => haptics.light()} />;',
      "<Button onPressIn={async () => { await triggerHaptic('light'); }} />;",
      '<Button onPressIn={haptics.selection} />;',
      '<Button onPressIn={triggerHaptic} />;',
      '<Button onPressIn={active ? () => haptics.light() : undefined} />;',
      'const handlePressIn = () => haptics.light(); <Button onPressIn={handlePressIn} />;',
      'function handlePressIn() { haptics.selection(); } <Button onPressIn={handlePressIn} />;',
      'const handler = useCallback(() => haptics.light(), []); <Button onPressIn={handler} />;',
      'const handler = React.useCallback(() => haptics.light(), []); <Button onPressIn={handler} />;',
    ].map((code) => ({ code: hapticsImport + code, errors: [pressIn] })),
    {
      code: "import { haptics as feedback } from '@cherrystudio/ui/haptics'; <Button onPressIn={feedback.light} />;",
      errors: [pressIn],
    },
    {
      filename: path.join(root, 'packages/ui/src/components/button/index.tsx'),
      code: "import { haptics } from '../../haptics'; <Button onPressIn={haptics.selection} />;",
      errors: [pressIn],
    },
    {
      code: "import * as Haptics from 'expo-haptics'; <Button onPressIn={Haptics.selectionAsync} />;",
      errors: [pressIn],
    },
    {
      code: "import { impactAsync as impact } from 'expo-haptics'; <Button onPressIn={() => impact()} />;",
      errors: [pressIn],
    },
  ],
});

const arbitrarySize = { messageId: 'arbitrarySize' };
uiTester.run('no-arbitrary-pixel-size', rules['no-arbitrary-pixel-size'], {
  valid: [
    '<View className="w-full max-w-180 h-11.5 size-4.5 ios:size-6.75 w-0.75" />;',
    '<View className="max-w-[45%] min-h-[50%] md:w-[86%]! size-[25%]" />;',
    'cn("max-w-1/2 max-h-[90vh] w-[50vw] min-w-[calc(100%_-_5%)]");',
    '<View accessibilityLabel="size-[18px]" className="border-[1px] text-[2rem]" />;',
    "useResolveClassNames('max-w-[60%] h-auto');",
  ],
  invalid: [
    ...[
      'size-[18px]',
      'max-w-[720px]',
      'h-[2.5rem]',
      'min-w-[1em]',
      'ios:!min-h-[31px]',
      'md:max-h-[46px]!',
      'dark:!-w-[2.5px]',
      'w-[248]',
      'h-[20pt]',
      'size-[var(--diameter)]',
      'max-w-[calc(100%_-_16px)]',
    ].map((token) => ({ code: `<View className="flex-1 ${token}" />;`, errors: [arbitrarySize] })),
    {
      code: 'const column = "max-w-[880px]"; <ScrollView contentContainerClassName={column} />;',
      errors: [arbitrarySize],
    },
    {
      code: 'cn({ "w-[94px]": active }, ["size-[17px]", dim && "max-h-[3em]"]);',
      errors: [arbitrarySize, arbitrarySize, arbitrarySize],
    },
    {
      code: 'useResolveClassNames(active ? `w-[88px] ${base} h-[70px]` : "w-full");',
      errors: [arbitrarySize, arbitrarySize],
    },
  ],
});

uiTester.run('no-presentation-props', rules['no-presentation-props'], {
  valid: [
    '<Inline gap="item"><Button touchTarget="control" size="sm" /></Inline>;',
    '<ImagePages width={viewport.width} height={measuredHeight} />;',
    '<ContentStack {...hostProps} />;',
    "const options = {style:'currency'}; const formatter = new Intl.NumberFormat('en', options);",
    '<Typography.Caption numberOfLines={2} />;',
    '<ModelAvatar size={avatarMetrics.record} />;',
    '<Stepper min={1} max={9} step={2} />;',
    '<FeatureGuideOverlay padding="wide" />;',
    '<Spinner color="foreground" size="sm" />;',
    '<Spinner color={busy ? "foreground" : "default"} size="sm" />;',
    '<Analytics.Plot color={flag ? Analytics.series.comparison : Analytics.series.primary} />;',
    '<Stack.Toolbar.Button tintColor={Color.ios.systemRed} />;',
    '<Transcript bottomInset={isSelecting ? selectionFooterHeight : 0} />;',
    '<Sheet contentTopInset={inline ? 0 : undefined} />;',
    '<GuideTarget fill />;',
  ],
  invalid: [
    '<Root style={sharedStyle} />;',
    '<Title className="text-lg" />;',
    '<Page contentContainerStyle={container} />;',
    '<Row trailingClassName={tone} />;',
    '<Button hitSlop={inset} />;',
    '<Row entering={preset} />;',
    '<Card padding={8} />;',
    '<Card padding={compact ? 8 : 16} />;',
    '<Card padding={compact ? 8 : undefined} />;',
    '<StateRegion bottomInset={measuredInset ?? 16} />;',
    '<VoiceVisualizer.Stage height={compact ? 48 : measuredHeight} />;',
    '<Card margin={12} />;',
    '<Card borderRadius={16} />;',
    '<Card backgroundColor={bg} />;',
    '<Card borderColor={border} />;',
    '<Spinner color="#ff0000" />;',
    '<Spinner color="red" />;',
    '<Spinner color="dodgerblue" />;',
    '<Spinner color={busy ? "#f00" : "#0f0"} />;',
    'const hex = "RGBA(0, 0, 0, 0.5)"; <Overlay tintColor={hex} />;',
    'const props={ size:24 }; <Avatar {...props} />;',
    'const height=50; <Group estimatedItemHeight={height} />;',
    'const base={style:props.style}; const attrs={...base}; <Root {...attrs} />;',
    'const value={textZoom:100}; <WebSurface {...(ready?value:{})} />;',
    'const opts={gap:8}; <Inline {...(show&&opts)} />;',
  ].map((code) => ({ code, errors: [{ messageId: 'presentation' }] })),
});

uiTester.run('no-icon-presentation-props', rules['no-icon-presentation-props'], {
  valid: [
    "import CheckIcon from '@cherrystudio/app-icons/icons/check'; <Button icon={<CheckIcon />} />;",
    "import CheckIcon from '@cherrystudio/app-icons/icons/check'; <CheckIcon accessibilityLabel='Done' />;",
    "import BoxIcon from '@cherrystudio/app-icons/icons/box'; import BoxesIcon from '@cherrystudio/app-icons/icons/boxes'; function Nav({ filled, ...props }) { const FallbackIcon = filled ? BoxesIcon : BoxIcon; return <FallbackIcon {...props} />; }",
    "import { Button } from '@cherrystudio/ui/components'; <Button size='sm' />;",
    "import { Spinner } from '@cherrystudio/ui/components'; <Spinner color='foreground' size='sm' />;",
  ],
  invalid: [
    "import CheckIcon from '@cherrystudio/app-icons/icons/check'; <CheckIcon size={16} />;",
    "import CheckIcon from '@cherrystudio/app-icons/icons/check'; <CheckIcon color='red' />;",
    "import CheckIcon from '@cherrystudio/app-icons/icons/check'; <CheckIcon className='size-4 text-primary' />;",
    "import CheckIcon from '@cherrystudio/app-icons/icons/check'; <CheckIcon style={iconStyle} />;",
    "import CheckIcon from '@cherrystudio/app-icons/icons/check'; <CheckIcon strokeWidth={2} />;",
    "import CheckIcon from '@cherrystudio/app-icons/icons/check'; const iconProps = { width: 20 }; <CheckIcon {...iconProps} />;",
    "import CheckIcon from '@cherrystudio/app-icons/icons/check'; const Icon = CheckIcon; <Icon size={16} />;",
    "import BoxIcon from '@cherrystudio/app-icons/icons/box'; import BoxesIcon from '@cherrystudio/app-icons/icons/boxes'; const FallbackIcon = filled ? BoxesIcon : BoxIcon; <FallbackIcon strokeWidth={3} />;",
  ].map((code) => ({ code, errors: [{ messageId: 'iconPresentation' }] })),
});

const staticStyle = { messageId: 'staticStyle' };
uiTester.run('no-static-inline-style', rules['no-static-inline-style'], {
  valid: [
    '<View className="flex-1 gap-2" style={{ paddingBottom: insets.bottom, width, height: height * 2 }} />;',
    '<ScrollView contentContainerStyle={{ paddingHorizontal: layoutSpacing.pageGutter, gap: layoutSpacing.itemGap }} />;',
    '<View style={[StyleSheet.absoluteFill, { gap: 0, paddingTop: 0, width: 1, minHeight: 0, shadowOffset: { width: 8, height: 4 } }]} />;',
    "const data = { width: 20, height: 30, gap: 8 }; <View data={data} style={{ width: '100%', height: measured }} />;",
    'const animated = useAnimatedStyle(() => ({ height: 24, gap: 4 })); <Animated.View style={animated} />;',
    'const GAP = 8; const snap = size + GAP; <View style={{ gap: GAP }} />;',
    'const limit = 234; <View style={{ maxHeight: limit }} onLayout={e => setClipped(e.nativeEvent.layout.height > limit)} />;',
    'const size = 44; function Row({ size }) { return <View style={{ width: size }} />; }',
    'const styles = StyleSheet.create({ list: { flex: 1 }, content: { gap: 12 } }); <LegendList style={styles.list} contentContainerStyle={[styles.content, measured]} />;',
    "import { KeyboardAvoidingView as KeyboardView } from 'react-native-keyboard-controller'; <KeyboardView style={{ flex: 1 }} />;",
    ...[
      'Svg',
      'Line',
      'Circle',
      'Path',
      'Rect',
      'WebView',
      'LegendList',
      'FlashList',
      'KeyboardAvoidingView',
      'KeyboardAwareScrollView',
      'BlurTargetView',
      'OverKeyboardView',
      'GestureHandlerRootView',
    ].map(
      (tag) => `<${tag} style={{ flex: 1, height: 24 }} contentContainerStyle={{ gap: 8 }} />;`,
    ),
  ],
  invalid: [
    ...[
      'padding',
      'paddingStart',
      'paddingHorizontal',
      'margin',
      'marginVertical',
      'marginBottom',
      'gap',
      'rowGap',
      'columnGap',
      'height',
      'width',
      'minHeight',
      'minWidth',
      'maxHeight',
      'maxWidth',
    ].map((prop) => ({ code: `<View style={{ ${prop}: 12 }} />;`, errors: [staticStyle] })),
    ...[
      "fontVariant: ['tabular-nums']",
      "borderCurve: 'continuous'",
      "width: '100%', height: '100%'",
      'marginLeft: -4',
      'flex: 1',
      'flexGrow: 0',
      'zIndex: 0',
      'zIndex: -3',
    ].map((property) => ({
      code: `<Animated.View style={{ ${property} }} />;`,
      errors: [staticStyle],
    })),
    {
      code: 'const row = { gap: 8 } as const; <ScrollView contentContainerStyle={[row, { paddingBottom: insets.bottom }]} />; <View style={row} />;',
      errors: [staticStyle],
    },
    {
      code: 'const size = 36; <Input style={compact ? { height: size, minHeight: 36, width: 64 } : undefined} />;',
      errors: [staticStyle, staticStyle, staticStyle],
    },
    {
      code: 'const inset = { paddingTop: 4 }; <Pressable style={({ pressed }) => ({ ...inset, opacity: pressed ? 0.6 : 1 })} />;',
      errors: [staticStyle],
    },
    {
      code: 'const styles = StyleSheet.create({ row: { flex: 1 }, list: { gap: 8 } }); <View style={styles.row} />; <FlashList style={[styles.row, styles.list]} />;',
      errors: [staticStyle],
    },
    {
      code: "StyleSheet.create({ row: { paddingBottom: 12, borderCurve: 'continuous' } });",
      errors: [staticStyle, staticStyle],
    },
    {
      code: "import { StyleSheet as S } from 'react-native'; S.create({ card: { width: 20 } });",
      errors: [staticStyle],
    },
    {
      code: '<Pressable style={({ pressed }) => { return [base, pressed && { gap: 8 }]; }} />;',
      errors: [staticStyle],
    },
  ],
});

const rawColor = { messageId: 'rawColor' };
uiTester.run('no-raw-black-white', rules['no-raw-black-white'], {
  valid: [
    '<View className="bg-constant-black/30 text-constant-white border-border" />;',
    '<Text accessibilityLabel="text-white" className="text-foreground" />;',
    "const label = 'bg-black'; cn('bg-whiteboard text-blackish dark:ring-constant-white');",
  ],
  invalid: [
    { code: "useResolveClassNames('bg-black/50');", errors: [rawColor] },
    ...[
      'bg-black',
      'text-white',
      'dark:border-white/60',
      'fill-black/5',
      'stroke-white',
      'active:ring-black/100!',
    ].map((token) => ({ code: `<View className="rounded-md ${token}" />;`, errors: [rawColor] })),
    {
      code: 'const bg = "bg-black"; <View className={active ? bg : "bg-card"} />;',
      errors: [rawColor],
    },
    {
      code: 'cn({ "text-white": active }, ["fill-black", dim && "ring-white/25"]);',
      errors: [rawColor, rawColor, rawColor],
    },
    {
      code: '<ScrollView contentContainerClassName={`${base} bg-white/80`} />;',
      errors: [rawColor],
    },
  ],
});

const borderRadius =
  '[cherry-ui] Numeric borderRadius literal -> Use Uniwind token radius classes (rounded-sm..rounded-4xl, rounded-full) or useResolveClassNames(...) for style-object APIs -> See DESIGN.md#shape-and-spacing.';
uiTester.run('no-numeric-border-radius', rules['no-numeric-border-radius'], {
  valid: [
    'const style = { borderRadius: 0, borderTopLeftRadius: 9999, borderBottomLeftRadius: radius };',
    'const style = { borderStartStartRadius: 0, borderEndEndRadius: 9999 };',
    'const square = 0; const pill = 9999; <View style={{ borderRadius: square, borderTopLeftRadius: pill }} />;',
    'const radius = 16; const data = { borderRadius: radius };',
    'const radius = 16; function Card(radius) { return <View style={{ borderRadius: radius }} />; }',
    "const radius = useResolveClassNames('rounded-xl'); const style = { borderStartEndRadius: radius.borderRadius };",
    '<View className="rounded-full" style={{ borderEndStartRadius: radius }} />;',
    'const payload = { borderRadius: 8, borderTopRightRadius: 12, borderEndStartRadius: 16 };',
  ],
  invalid: [
    ...[
      'borderRadius',
      'borderTopLeftRadius',
      'borderTopRightRadius',
      'borderBottomLeftRadius',
      'borderBottomRightRadius',
      'borderStartStartRadius',
      'borderStartEndRadius',
      'borderEndStartRadius',
      'borderEndEndRadius',
    ].map((prop) => ({ code: `<View style={{ '${prop}': 8 }} />;`, errors: [borderRadius] })),
    {
      code: 'StyleSheet.create({ card: { borderBottomLeftRadius: 16, borderTopRightRadius: 12 } });',
      errors: [borderRadius, borderRadius],
    },
    {
      code: 'const CARD_RADIUS = 16 as const; <View style={[base, active ? { borderRadius: CARD_RADIUS } : null]} />;',
      errors: [borderRadius],
    },
    {
      code: 'const radius = 32; useAnimatedStyle(() => ({ borderTopLeftRadius: radius }));',
      errors: [borderRadius],
    },
    {
      code: 'const radius = 16; <View style={{ borderRadius: active ? radius : 0 }} />;',
      errors: [borderRadius],
    },
    {
      code: 'const radius = 12; StyleSheet.create({ card: { borderTopRightRadius: radius } });',
      errors: [borderRadius],
    },
    {
      code: 'const style = { borderEndStartRadius: 12 as const };',
      errors: [borderRadius],
    },
  ],
});

const fontWeight =
  '[cherry-ui] Numeric fontWeight literal -> Use Uniwind font-normal (400), font-medium (500), or font-semibold (600) -> See DESIGN.md#typography.';
uiTester.run('no-numeric-font-weight', rules['no-numeric-font-weight'], {
  valid: [
    "const style = { fontWeight: 'normal' };",
    'const style = { fontWeight: regularWeight };',
    'const payload = { fontWeight: 300 };',
    '<Text className="font-semibold" />;',
  ],
  invalid: [
    ...[100, 200, 300, 400, 500, 600, 700, 800, 900].flatMap((weight) =>
      [weight, String(weight)].map((value) => ({
        code: `const style = { fontWeight: ${JSON.stringify(value)} };`,
        errors: [fontWeight],
      })),
    ),
    {
      code: "const styles = StyleSheet.create({ title: { fontWeight: '300' } });",
      errors: [fontWeight],
    },
    { code: '<Text style={{ fontWeight: 300 }} />;', errors: [fontWeight] },
    {
      code: "const title = { fontWeight: '300' as const }; <Text style={[base, title]} />;",
      errors: [fontWeight],
    },
    { code: 'const style = { fontWeight: 650 };', errors: [fontWeight] },
  ],
});

uiTester.run('no-identical-ternary-style', rules['no-identical-ternary-style'], {
  valid: [
    "active ? 'text-foreground' : 'text-muted-foreground';",
    'active ? 1 : 1;',
    "active ? 'text-foreground' : fallback;",
    "const status = ready ? 'ok' : 'ok';",
    "<Text accessibilityLabel={active ? 'Title' : 'Title'} />;",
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

const caseKey = (filePath: string, source: string) => `${filePath}\0${source}`;
const configCases = new Map<string, { id: string; filePath: string; source: string }>();
let configResults = new Map<string, LintDiagnostic[]>();

function registerConfigCase(filePath: string, source: string) {
  const id = caseKey(filePath, source);
  if (!configCases.has(id)) {
    configCases.set(id, { id, filePath, source });
  }
}

function lintWithConfig(filePath: string, source: string): LintDiagnostic[] {
  return configResults.get(caseKey(filePath, source)) ?? lintSingleFile(filePath, source);
}

const manualPressScaleConfigCode = `${pressableImport}
  function useCardPress() {
    const handlers = { shrink() { ${manualScale}; } } as const;
    return handlers;
  }
  export function Card() {
    const { shrink } = useCardPress();
    return <Pressable onPressIn={shrink} />;
  }`;

const arbitrarySpacingCases = [
  {
    filename: 'src/frontend/components/Card.tsx',
    code: '<View className="flex p-[9px] rounded-[18px]" />;',
    rejected: ['p-[9px]', 'rounded-[18px]'],
  },
  {
    filename: 'src/app/example.tsx',
    code: '<View className={cn(active && "pl-[52px]", `gap-[2.5px] ${base} rounded-t-[22px]`)} />;',
    rejected: ['pl-[52px]', 'gap-[2.5px]', 'rounded-t-[22px]'],
  },
  {
    filename: 'src/frontend/components/Row.tsx',
    code: '<View className={`${base} gap-y-[5px] ${active ? "rounded-br-[7px]" : "rounded-lg"}`} />;',
    rejected: ['gap-y-[5px]', 'rounded-br-[7px]'],
  },
  {
    filename: 'src/shared/fixture.ts',
    code: 'cn("md:ps-[3px] -mt-[5px]", { "me-[6px]": active });',
    rejected: ['md:ps-[3px]', '-mt-[5px]', 'me-[6px]'],
  },
  {
    filename: 'src/frontend/components/Panel.tsx',
    code: '<View accessibilityLabel="p-[9px]" className={cn("p-2.5 rounded-3xl", "w-[42px] max-w-[48%] border-[1.5px] text-[11px]")} />;',
    rejected: [],
  },
  {
    filename: 'packages/ui/src/layout/fixture/index.tsx',
    code: '<View className="p-[9px] rounded-[18px]" />;',
    rejected: [],
  },
] as const;

const fixedSizeScopeCases = [
  ['src/frontend/components/Row.tsx', true],
  ['src/shared/Row.tsx', true],
  ['packages/ui/src/components/row.tsx', false],
] as const;
const fixedSizeScopeCode = '<View className="p-[3px] rounded-[17px] h-[34px] max-w-[45%]" />;';

const fixedColorScopeCode = '<View className="bg-black" style={{ gap: 4 }} />;';

const visualRuleScopeCases = [
  ['src/backend/services/fixture.ts', 0],
  ['src/shared/data/fixture.ts', 0],
  ['src/frontend/components/fixture/index.tsx', 3],
  ['packages/ui/src/components/fixture/index.tsx', 3],
] as const;
const visualRuleScopeCode =
  "const style = { fontWeight: 300, borderRadius: 8, color: active ? 'red' : 'red' };";

const tokenEnforcementFiles = [
  'packages/ui/src/components/bottom-tab-bar/bottom-tab-bar.ios.tsx',
  'packages/ui/src/components/composer/components/composer-editor/index.tsx',
  'packages/ui/src/background-activity/background-activity.preview.tsx',
  'packages/ui/src/components/markdown-text/components/markdown-text/index.tsx',
  'packages/ui/src/components/tabs/tabs.ios.tsx',
  'src/frontend/appShell/navigationShell/NavTabStrip.tsx',
  'src/frontend/hooks/useCanvasCamera.ts',
  'src/frontend/hooks/useImageZoom.ts',
];
const tokenEnforcementCode =
  animations +
  "const style = { borderRadius: 12, fontWeight: '600' }; withTiming(1, { duration: 90 });";

const animatedLayoutOwnershipCases = [
  ['src/frontend/appShell/sidebar/components/SidebarSessionBranch.tsx', 1],
  [
    'src/frontend/features/chat/components/ChatWorkspace/components/ExpandedAnswerProvider/index.tsx',
    1,
  ],
  ['packages/ui/src/layout/keyboard-spacer/index.tsx', 0],
  ['packages/ui/src/layout/page-container.tsx', 1],
  ['packages/ui/src/components/composer/components/composer-editor/index.tsx', 0],
] as const;
const animatedLayoutOwnershipCode = hooks + 'useAnimatedStyle(() => ({ height: y.get() }));';

const gestureHandler = 'react-native-gesture-handler';
const textInputReplacement =
  "Use Input (with variant='bare' or multilineMode='autoGrow'|'fill' when needed) or SearchField from '@cherrystudio/ui/components'.";
const productFiles = [
  'src/frontend/appShell/cloud/AlipayCheckoutPanel/index.tsx',
  'src/shared/data/types/probe.ts',
  'src/frontend/components/ModelPicker/components/ModelPickerFastScroller.tsx',
  'src/frontend/utils/openExternalUrl.ts',
];
const flatListReplacement =
  "Use Catalog, DirectoryList or Gallery from '@cherrystudio/ui/components'.";
const sectionListReplacement =
  "Use DirectoryList from '@cherrystudio/ui/components' for grouped data.";
const rnReplacements = {
  TouchableWithoutFeedback:
    "Use Button or TactilePressable from '@cherrystudio/ui/components'. Implement animations and gestures inside CherryUI.",
  Button: "Use Button from '@cherrystudio/ui/components'.",
  Image: "Use Image from '@cherrystudio/ui/components'.",
  Switch: "Use Switch or Section.SwitchItem from '@cherrystudio/ui/components'.",
  Alert: "Use useAlert() or Alert from '@cherrystudio/ui/components'.",
  SafeAreaView: 'Use the host safe-area measurements with a CherryUI layout.',
  ActivityIndicator: "Use Spinner from '@cherrystudio/ui/components'.",
  TextInput: textInputReplacement,
  Modal:
    "Use navigation screens, Dialog, or BottomSheet from '@cherrystudio/ui/components' instead of raw react-native Modal.",
  FlatList: flatListReplacement,
  SectionList: sectionListReplacement,
};
const blockedProductPackages = [
  [
    'react-native-safe-area-context',
    'SafeAreaView',
    'Use the host safe-area measurements with a CherryUI layout.',
  ],
  ['expo-image', 'Image', '@cherrystudio/ui/components'],
  [
    'react-native-reanimated',
    'useReducedMotion',
    "useLiveReducedMotion or useAmbientMotion from '@cherrystudio/ui/motion-preferences'",
  ],
  ['expo-blur', 'BlurView', '@cherrystudio/ui/materials'],
  ['expo-linear-gradient', 'LinearGradient', '@cherrystudio/ui/materials'],
] as const;
const productLists = ['Catalog', 'DirectoryList', 'Gallery'];
const listFiles = [
  'src/frontend/components/ArtifactPreview/components/ArtifactImagePages/index.tsx',
  'src/frontend/features/drawings/components/PaintingTemplateStrip/index.tsx',
  'src/frontend/features/paintings/components/PaintingImageSelection/index.tsx',
];
const touchables = ['TouchableOpacity', 'TouchableHighlight', 'TouchableWithoutFeedback'];
const uiPackageAllowedAdapters = [
  ['components/image/index.tsx', 'react-native', 'Image'],
  ['components/image/index.tsx', 'expo-image', 'Image'],
  ['materials/blur-backdrop/index.tsx', 'expo-blur', 'BlurView'],
  ['materials/edge-scrim/index.tsx', 'expo-linear-gradient', 'LinearGradient'],
] as const;
const nativeAdapterAllowCases = [
  ['packages/ui/src/components/input/control/index.tsx', 'TextInput'],
  ['packages/ui/src/components/menu/menu-overlay/index.tsx', 'Modal'],
  ['packages/ui/src/components/loading/spinner/spinner-control/index.tsx', 'ActivityIndicator'],
] as const;
const cherryUiOwnedValues = [
  ['react-native', 'View'],
  ['react-native', 'Text'],
  ['react-native', 'Pressable'],
  ['react-native', 'StyleSheet'],
  ['react-native', 'ScrollView'],
  ['react-native-reanimated', 'useAnimatedStyle'],
  ['react-native-reanimated', 'withTiming'],
  ['react-native-webview', 'WebView'],
  ['@legendapp/list/react-native', 'LegendList'],
  ['@shopify/flash-list', 'FlashList'],
  ['uniwind', 'useResolveClassNames'],
  ['@cherrystudio/ui/utils', 'cn'],
  ['@cherrystudio/ui/utils', 'useThemeColor'],
  ['@cherrystudio/ui/layout', 'layoutSpacing'],
  ['@cherrystudio/ui/layout', 'CONTENT_WIDTH_CLASSES'],
  ['@cherrystudio/ui/layout', 'useFullScreenLayer'],
  ['@cherrystudio/ui/layout', 'useIsFullScreenLayerPresented'],
  ['@cherrystudio/ui/layout', 'MessageListLiveTailProvider'],
  ['@cherrystudio/ui/motion', 'duration'],
  ['@cherrystudio/ui/materials', 'EdgeScrim'],
  [gestureHandler, 'Gesture'],
  [gestureHandler, 'GestureDetector'],
  [gestureHandler, 'Swipeable'],
  [gestureHandler, 'ScrollView'],
] as const;
const allowedHostTypes = [
  ['react-native-reanimated', 'SharedValue'],
  ['react-native-webview', 'WebView'],
  ['@legendapp/list/react-native', 'LegendListRef'],
] as const;
const allowedFieldTypes = [
  ['react-native', 'TextInputInstance'],
  ['react-native', 'TextInputProps'],
  [gestureHandler, 'TextInputProps'],
] as const;

function importSnippet(names: string[], source = 'react-native'): string {
  const imports = names.join(', ');
  return `import { ${imports} } from '${source}'; export { ${imports} };`;
}

beforeAll(() => {
  registerConfigCase('src/frontend/components/Card.tsx', manualPressScaleConfigCode);
  registerConfigCase(
    'packages/ui/src/components/tactile-pressable/index.tsx',
    manualPressScaleConfigCode,
  );
  for (const item of arbitrarySpacingCases) registerConfigCase(item.filename, item.code);
  for (const [filename] of fixedSizeScopeCases) {
    registerConfigCase(filename, fixedSizeScopeCode);
    registerConfigCase(filename, fixedColorScopeCode);
  }
  for (const [filename] of visualRuleScopeCases) registerConfigCase(filename, visualRuleScopeCode);
  for (const filename of tokenEnforcementFiles) registerConfigCase(filename, tokenEnforcementCode);
  for (const [filename] of animatedLayoutOwnershipCases) {
    registerConfigCase(filename, animatedLayoutOwnershipCode);
  }

  for (const filePath of productFiles) {
    registerConfigCase(filePath, importSnippet(Object.keys(rnReplacements)));
    registerConfigCase(filePath, importSnippet(['PanResponder']));
    registerConfigCase(filePath, importSnippet(['Pressable'], gestureHandler));
    registerConfigCase(
      filePath,
      importSnippet(['Switch', 'TextInput', ...touchables], gestureHandler),
    );
  }
  for (const [source, name] of blockedProductPackages) {
    registerConfigCase(productFiles[0], importSnippet([name], source));
  }
  registerConfigCase(
    'src/backend/services/file/preview/index.ts',
    "import { useReducedMotion as useMotion } from 'react-native-reanimated'; export { useMotion };",
  );
  registerConfigCase(
    productFiles[0],
    importSnippet(['useSafeAreaInsets'], 'react-native-safe-area-context'),
  );
  registerConfigCase(
    'packages/ui/src/layout/fixture/index.tsx',
    importSnippet(['SafeAreaView'], 'react-native-safe-area-context'),
  );
  registerConfigCase(
    productFiles[0],
    importSnippet(
      ['useAmbientMotion', 'useLiveReducedMotion'],
      '@cherrystudio/ui/motion-preferences',
    ),
  );
  registerConfigCase(
    'packages/ui/src/motion-preferences.ts',
    importSnippet(['useReducedMotion'], 'react-native-reanimated'),
  );
  for (const filePath of [
    'src/backend/services/file/preview/index.ts',
    'src/frontend/features/paintings/components/PaintingFocusCanvas/index.tsx',
  ]) {
    registerConfigCase(
      filePath,
      "import type { ImageProps, ImageSource } from 'expo-image'; export type { ImageProps, ImageSource };",
    );
  }
  const previewDecoderCode =
    "import { Image } from 'expo-image'; export const decode = Image.loadAsync;";
  registerConfigCase('src/backend/services/file/preview/index.ts', previewDecoderCode);
  registerConfigCase('src/backend/services/file/storage/index.ts', previewDecoderCode);
  registerConfigCase(
    'src/frontend/features/paintings/components/PaintingFocusCanvas/index.tsx',
    "import { useImage, type ImageRef } from 'expo-image'; export { useImage, type ImageRef };",
  );
  for (const [file, source, name] of uiPackageAllowedAdapters) {
    registerConfigCase(`packages/ui/src/${file}`, importSnippet([name], source));
  }
  for (const filePath of listFiles) {
    registerConfigCase(filePath, importSnippet(['FlatList']));
    registerConfigCase(filePath, importSnippet(productLists, '@cherrystudio/ui/components'));
  }
  registerConfigCase(
    'packages/ui/src/components/image-editor/image-adjustment-slider/index.tsx',
    importSnippet(['PanResponder']),
  );
  registerConfigCase(
    'packages/ui/src/components/image-editor/image-adjustment-slider/index.tsx',
    importSnippet(['Switch', 'TextInput', ...touchables], gestureHandler),
  );
  registerConfigCase(
    'packages/ui/src/components/drawer/pressable/index.tsx',
    importSnippet(['Pressable'], gestureHandler),
  );
  const sidebarDir = 'src/frontend/appShell/sidebar/components';
  for (const filePath of [
    sidebarDir + '/SidebarPressable.tsx',
    sidebarDir + '/SidebarFooter.tsx',
    sidebarDir + '/__tests__/SidebarFooter.test.tsx',
  ]) {
    registerConfigCase(filePath, importSnippet(['Pressable'], gestureHandler));
  }
  for (const name of ['FlatList', 'SectionList']) {
    for (const filePath of [productFiles[0], ...listFiles]) {
      registerConfigCase(filePath, importSnippet([name], gestureHandler));
    }
  }
  for (const source of ['react-native', gestureHandler]) {
    registerConfigCase(
      'packages/ui/src/components/list/index.tsx',
      importSnippet(['FlatList', 'SectionList'], source),
    );
  }
  for (const [source, name] of allowedFieldTypes) {
    registerConfigCase(
      'src/frontend/features/settings/profile/index.tsx',
      `import type { ${name} } from '${source}'; export type { ${name} };`,
    );
  }
  for (const [filePath, name] of nativeAdapterAllowCases) {
    registerConfigCase(filePath, importSnippet([name]));
  }
  for (const [source, name] of cherryUiOwnedValues) {
    const code = `import { ${name} as NativeValue } from '${source}'; export {NativeValue};`;
    registerConfigCase('src/frontend/components/fixture/index.tsx', code);
    registerConfigCase('packages/ui/src/components/fixture/index.tsx', code);
  }
  for (const [source, name] of allowedHostTypes) {
    registerConfigCase(
      'src/frontend/components/fixture/index.tsx',
      `import type { ${name} } from '${source}'; export type { ${name} };`,
    );
  }

  configResults = lintFilesInWaves([...configCases.values()]);
});

it('enables the manual press-scale guard only in product source', () => {
  const app = lintWithConfig('src/frontend/components/Card.tsx', manualPressScaleConfigCode);
  expect(app.filter(({ ruleId }) => ruleId === manualPressScaleRule)).toMatchObject([
    {
      severity: 'error',
      message: expect.stringContaining(
        '[cherry-motion] Avoid hand-wiring Pressable press-scale animations',
      ),
    },
  ]);
  const ui = lintWithConfig(
    'packages/ui/src/components/tactile-pressable/index.tsx',
    manualPressScaleConfigCode,
  );
  expect(ui.filter(({ ruleId }) => ruleId === manualPressScaleRule)).toEqual([]);
});

it.each(arbitrarySpacingCases)(
  'checks arbitrary spacing and radius in $filename',
  ({ filename, code, rejected }) => {
    const messages = lintWithConfig(filename, code);
    const violations = messages.filter(
      ({ ruleId }) => ruleId === 'cherry-ui/no-arbitrary-spacing-radius',
    );
    expect(violations).toMatchObject(
      rejected.map((name) => ({ severity: 'error', message: expect.stringContaining(name) })),
    );
  },
);

it.each(fixedSizeScopeCases)(
  'checks fixed sizes independently of spacing and radius in %s',
  (filename, product) => {
    const messages = lintWithConfig(filename, fixedSizeScopeCode);
    expect(
      messages.filter(({ ruleId }) => ruleId === 'cherry-ui/no-arbitrary-pixel-size'),
    ).toMatchObject([{ severity: 'error', message: expect.stringContaining('h-[34px]') }]);
    expect(
      messages.filter(({ ruleId }) => ruleId === 'cherry-ui/no-arbitrary-spacing-radius'),
    ).toHaveLength(product ? 2 : 0);
  },
);

it.each(fixedSizeScopeCases)(
  'checks fixed colors and scopes static layout in %s',
  (filename, product) => {
    const messages = lintWithConfig(filename, fixedColorScopeCode);
    expect(messages.filter(({ ruleId }) => ruleId === 'cherry-ui/no-raw-black-white')).toHaveLength(
      1,
    );
    expect(
      messages.filter(({ ruleId }) => ruleId === 'cherry-ui/no-static-inline-style'),
    ).toHaveLength(product ? 1 : 0);
  },
);

it.each(visualRuleScopeCases)('scopes visual rules in %s', (filename, count) => {
  const messages = lintWithConfig(filename, visualRuleScopeCode);
  expect(messages.filter((message) => message.ruleId.startsWith('cherry-ui/'))).toHaveLength(count);
});

describe('CherryUI enforcement boundaries', () => {
  it('has no legacy UI allowlist', () => {
    expect(
      readFileSync(path.join(root, 'scripts/oxlint/cherryUiConfig.mts'), 'utf8'),
    ).not.toContain('legacyUiAllowlist');
  });

  it.each(tokenEnforcementFiles)('enforces motion, radius and weight tokens in %s', (filename) => {
    const messages = lintWithConfig(filename, tokenEnforcementCode);
    expect(messages.map(({ ruleId }) => ruleId)).toEqual(
      expect.arrayContaining([
        'cherry-motion/no-inline-motion-config',
        'cherry-ui/no-numeric-border-radius',
        'cherry-ui/no-numeric-font-weight',
      ]),
    );
  });

  it.each(animatedLayoutOwnershipCases)(
    'limits animated layout ownership in %s',
    (filename, count) => {
      const messages = lintWithConfig(filename, animatedLayoutOwnershipCode);
      expect(
        messages.filter(({ ruleId }) => ruleId === 'cherry-motion/no-layout-animated-style'),
      ).toHaveLength(count);
    },
  );
});

describe('React Native UI imports', () => {
  function lintImports(filePath: string, names: string[], source = 'react-native') {
    return lintWithConfig(filePath, importSnippet(names, source));
  }

  it.each(productFiles)('reports native UI replacements in %s', (filePath) => {
    const messages = lintImports(filePath, Object.keys(rnReplacements));
    const restricted = messages.filter(({ ruleId }) => ruleId === 'no-restricted-imports');
    expect(restricted.map(({ message }) => message)).toEqual(
      Object.entries(rnReplacements).map(
        ([name, replacement]) =>
          `'${name}' import from 'react-native' is restricted. ${replacement}`,
      ),
    );
  });

  it.each(blockedProductPackages)('blocks %s in product UI', (source, name, replacement) => {
    const messages = lintImports(productFiles[0], [name], source);
    expect(messages).toMatchObject([
      { ruleId: 'no-restricted-imports', message: expect.stringContaining(replacement) },
    ]);
  });

  it('blocks aliased startup reads even where other product imports are exempt', () => {
    const messages = lintWithConfig(
      'src/backend/services/file/preview/index.ts',
      "import { useReducedMotion as useMotion } from 'react-native-reanimated'; export { useMotion };",
    );
    expect(messages).toMatchObject([
      { ruleId: 'no-restricted-imports', message: expect.stringContaining('useReducedMotion') },
    ]);
  });

  it('allows safe-area measurements and keeps native safe-area adapters available in CherryUI', () => {
    const source = 'react-native-safe-area-context';
    expect(lintImports(productFiles[0], ['useSafeAreaInsets'], source)).toEqual([]);
    expect(
      lintImports('packages/ui/src/layout/fixture/index.tsx', ['SafeAreaView'], source),
    ).toEqual([]);
  });

  it('allows live product preferences and the native read inside CherryUI', () => {
    expect(
      lintImports(
        productFiles[0],
        ['useAmbientMotion', 'useLiveReducedMotion'],
        '@cherrystudio/ui/motion-preferences',
      ),
    ).toEqual([]);
    expect(
      lintImports(
        'packages/ui/src/motion-preferences.ts',
        ['useReducedMotion'],
        'react-native-reanimated',
      ),
    ).toEqual([]);
  });

  it.each([
    'src/backend/services/file/preview/index.ts',
    'src/frontend/features/paintings/components/PaintingFocusCanvas/index.tsx',
  ])('keeps expo-image display types restricted in %s', (filePath) => {
    const messages = lintWithConfig(
      filePath,
      "import type { ImageProps, ImageSource } from 'expo-image'; export type { ImageProps, ImageSource };",
    );
    expect(messages).toMatchObject(
      ['ImageProps', 'ImageSource'].map((name) => ({
        ruleId: 'no-restricted-imports',
        message: expect.stringContaining(`'${name}' import`),
      })),
    );
  });

  it('allows only the preview decoder to import the native expo-image Image', () => {
    const code = "import { Image } from 'expo-image'; export const decode = Image.loadAsync;";
    const owner = lintWithConfig('src/backend/services/file/preview/index.ts', code);
    const neighbor = lintWithConfig('src/backend/services/file/storage/index.ts', code);
    expect(owner).toEqual([]);
    expect(neighbor).toMatchObject([{ ruleId: 'no-restricted-imports' }]);
  });

  it('allows painting canvas image loading without importing the display component', () => {
    const messages = lintWithConfig(
      'src/frontend/features/paintings/components/PaintingFocusCanvas/index.tsx',
      "import { useImage, type ImageRef } from 'expo-image'; export { useImage, type ImageRef };",
    );
    expect(messages).toEqual([]);
  });

  it.each(uiPackageAllowedAdapters)('allows %s to import from %s', (file, source, name) => {
    expect(lintImports(`packages/ui/src/${file}`, [name], source)).toEqual([]);
  });

  it.each(listFiles)('allows the suggested CherryUI collections in %s', (filePath) => {
    expect(lintImports(filePath, productLists, '@cherrystudio/ui/components')).toEqual([]);
  });

  it.each(listFiles)('blocks native FlatList in %s', (filePath) => {
    expect(lintImports(filePath, ['FlatList'])).toMatchObject([
      { ruleId: 'no-restricted-imports', message: expect.stringContaining(flatListReplacement) },
    ]);
  });

  it.each([
    ...productFiles,
    'packages/ui/src/components/image-editor/image-adjustment-slider/index.tsx',
  ])('blocks PanResponder in %s', (filePath) => {
    expect(lintImports(filePath, ['PanResponder'])).toContainEqual(
      expect.objectContaining({
        ruleId: 'no-restricted-imports',
        message: expect.stringContaining('PanResponder'),
      }),
    );
  });

  it('keeps the drawer gesture adapter inside CherryUI', () => {
    expect(
      lintImports(
        'packages/ui/src/components/drawer/pressable/index.tsx',
        ['Pressable'],
        gestureHandler,
      ),
    ).toEqual([]);
    const directory = 'src/frontend/appShell/sidebar/components';
    for (const filePath of [
      ...productFiles,
      directory + '/SidebarPressable.tsx',
      directory + '/SidebarFooter.tsx',
      directory + '/__tests__/SidebarFooter.test.tsx',
    ]) {
      expect(lintImports(filePath, ['Pressable'], gestureHandler)).toContainEqual(
        expect.objectContaining({
          ruleId: 'no-restricted-imports',
          message: expect.stringContaining('Drawer.Button'),
        }),
      );
    }
  });

  it.each([
    ['FlatList', flatListReplacement],
    ['SectionList', sectionListReplacement],
  ])('blocks Gesture Handler %s in product code', (name, replacement) => {
    for (const filePath of [productFiles[0], ...listFiles]) {
      const messages = lintImports(filePath, [name], gestureHandler);
      expect(messages).toEqual([
        expect.objectContaining({
          ruleId: 'no-restricted-imports',
          message: expect.stringContaining(replacement),
        }),
      ]);
    }
  });

  it.each(['react-native', gestureHandler])('allows lists from %s inside CherryUI', (source) => {
    expect(
      lintImports('packages/ui/src/components/list/index.tsx', ['FlatList', 'SectionList'], source),
    ).toEqual([]);
  });

  it.each(allowedFieldTypes)('allows product fields to reference %s type %s', (source, name) => {
    const messages = lintWithConfig(
      'src/frontend/features/settings/profile/index.tsx',
      `import type { ${name} } from '${source}'; export type { ${name} };`,
    );
    expect(messages).toEqual([]);
  });

  it.each(nativeAdapterAllowCases)('allows the native adapter import in %s', (filePath, name) => {
    expect(lintImports(filePath, [name])).toEqual([]);
  });

  const touchableErrors = touchables.map(
    (name) =>
      `'${name}' import from '${gestureHandler}' is restricted. Use TactilePressable or Button from '@cherrystudio/ui/components'. Keep custom gestures inside CherryUI.`,
  );

  it.each(productFiles)('blocks Gesture Handler controls in %s', (filePath) => {
    const messages = lintImports(filePath, ['Switch', 'TextInput', ...touchables], gestureHandler);
    const restricted = messages.filter(({ ruleId }) => ruleId === 'no-restricted-imports');
    expect(restricted.map(({ message }) => message)).toEqual([
      `'Switch' import from '${gestureHandler}' is restricted. Use Switch or Section.SwitchItem from '@cherrystudio/ui/components'.`,
      `'TextInput' import from '${gestureHandler}' is restricted. ${textInputReplacement}`,
      ...touchableErrors,
    ]);
  });

  it('blocks Gesture Handler touchables but allows Switch and TextInput inside CherryUI', () => {
    const messages = lintImports(
      'packages/ui/src/components/image-editor/image-adjustment-slider/index.tsx',
      ['Switch', 'TextInput', ...touchables],
      gestureHandler,
    );
    expect(messages.map(({ message }) => message)).toEqual(touchableErrors);
  });

  it.each(cherryUiOwnedValues)('keeps %s value %s in CherryUI', (source, name) => {
    const code = `import { ${name} as NativeValue } from '${source}'; export {NativeValue};`;
    const product = lintWithConfig('src/frontend/components/fixture/index.tsx', code);
    expect(product).toMatchObject([{ ruleId: 'no-restricted-imports' }]);
    const component = lintWithConfig('packages/ui/src/components/fixture/index.tsx', code);
    expect(component).toEqual([]);
  });

  it.each(allowedHostTypes)('allows native host types from %s', (source, name) => {
    const messages = lintWithConfig(
      'src/frontend/components/fixture/index.tsx',
      `import type { ${name} } from '${source}'; export type { ${name} };`,
    );
    expect(messages).toEqual([]);
  });
});
