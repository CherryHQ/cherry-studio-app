import { type LintDiagnostic, lintFilesInWaves, lintSingleFile } from '../testHarness';

const layoutFile = 'src/app/example/_layout.tsx';
const screenFile = 'src/frontend/features/example/ExampleScreen.tsx';

const rawTransitionBlocked: ReadonlyArray<readonly [string, number]> = [
  ['<Stack screenOptions={{ animation: "fade" }} />;', 1],
  ['<Stack.Screen name="detail" options={{ presentation: "modal" }} />;', 1],
  ['<Stack.Screen name="detail" options={{ fullScreenGestureEnabled: true }} />;', 1],
  ['<Stack.Screen name="detail" options={{ animationMatchesGesture: true }} />;', 1],
  ['<Stack.Screen name="detail" options={{ gestureResponseDistance: { start: 50 } }} />;', 1],
  [
    '<Stack.Screen name="detail" options={({ route }) => (route.params ? { gestureEnabled: false } : { animation: "none" })} />;',
    2,
  ],
  ['const opts = { gestureEnabled: false }; <Stack.Screen name="detail" options={opts} />;', 1],
  [
    'const opts = useMemo(() => ({ animation: "fade" }), []); <Stack.Screen name="detail" options={opts} />;',
    1,
  ],
  ['const props = { options: { gestureEnabled: false } }; <Stack.Screen {...props} />;', 1],
  [
    'const custom = { animation: "fade" }; <Stack.Screen name="detail" options={{ ...custom }} />;',
    1,
  ],
  ['<Stack.Screen name="detail" options={{ sheetShouldOverflowTopInset: true }} />;', 1],
  ['<Stack.Screen name="detail" options={{ sheetResizeAnimationEnabled: false }} />;', 1],
  [
    "import { Stack as AppStack } from 'expo-router'; <AppStack screenOptions={{ animation: 'none' }} />;",
    1,
  ],
  ['<CustomTabs.Screen name="a" options={{ animation: "fade" }} />;', 1],
  ['<Drawer screenOptions={{ swipeEnabled: false }} />;', 1],
  ['<Tabs screenOptions={{ animation: "shift" }} />;', 1],
  ['navigation.setOptions({ gestureEnabled: false });', 1],
  ['const nav = useNavigation(); nav.setOptions({ animationDuration: 200 });', 1],
  [
    "import { useNavigation as useNav } from 'expo-router'; const routerNav = useNav(); routerNav.setOptions({ animation: 'none' });",
    1,
  ],
];

const rawTransitionAllowed = [
  '<Stack screenOptions={appearance.form} />;',
  '<Stack.Screen name="detail" options={appearance.hidden} />;',
  '<Stack.Screen name="detail" options={routeOptions.authLock(true)} />;',
  '<Stack.Screen name="detail" options={routeOptions.mediaViewerMode("zoomed")} />;',
  '<Stack.Screen name="detail" options={routeOptions.headerVisibility(false)} />;',
  'navigation.setOptions({ title: "Example" });',
  'chart.setOptions({ animation: false });',
  'nav.setOptions({ animation: false });',
  'tree.getParent().setOptions({ gestureEnabled: false });',
];

const layoutAppearanceBlocked = [
  '<Stack />;',
  '<Stack screenOptions={{ headerShown: false }} />;',
  'const custom = { headerShadowVisible: false }; <Stack screenOptions={custom} />;',
  'const opts = { headerShown: false }; <Stack screenOptions={appearance.root}><Stack.Screen name="index" options={opts} /></Stack>;',
  '<Stack screenOptions={appearance.root}><Stack.Screen name="index" options={{ headerShown: false }} /></Stack>;',
];

const layoutAppearanceAllowed = [
  'const appearance = useStackAppearance(); <Stack screenOptions={appearance.root}><Stack.Screen name="index" options={appearance.hidden} /></Stack>;',
  'const appearance = useStackAppearance(); <Stack screenOptions={withCrossTabStackOptions(appearance.form)}><Stack.Screen name="index" options={appearance.moduleStack} /></Stack>;',
  'const appearance = useStackAppearance(); <Stack screenOptions={appearance.moduleStack}><Stack.Screen name="index" options={routeOptions.headerVisibility(false)} /></Stack>;',
  'const appearance = useStackAppearance(); const rootOpts = useMemo(() => ({ ...appearance.conversationRoot }), [appearance]); const pushedOpts = useMemo(() => ({ ...appearance.conversationPushed }), [appearance]); const a = useMemo(() => withCrossTabStackOptions(rootOpts), [rootOpts]); const b = useMemo(() => withCrossTabStackOptions(pushedOpts), [pushedOpts]); <Stack screenOptions={(ctx) => (ctx.route.key ? b(ctx) : a(ctx))} />;',
];

const caseKey = (filePath: string, source: string) => `${filePath}\0${source}`;
let cached = new Map<string, LintDiagnostic[]>();

beforeAll(() => {
  const unique = new Map<string, { id: string; filePath: string; source: string }>();
  const add = (filePath: string, source: string) => {
    const id = caseKey(filePath, source);
    if (!unique.has(id)) unique.set(id, { id, filePath, source });
  };
  for (const [code] of rawTransitionBlocked) add(screenFile, code);
  for (const code of rawTransitionAllowed) add(screenFile, code);
  for (const code of layoutAppearanceBlocked) add(layoutFile, code);
  for (const code of layoutAppearanceAllowed) add(layoutFile, code);
  cached = lintFilesInWaves([...unique.values()]);
});

function violations(code: string, rule: string, filename: string): LintDiagnostic[] {
  const messages = cached.get(caseKey(filename, code)) ?? lintSingleFile(filename, code);
  return messages.filter(({ ruleId }) => ruleId === rule);
}

describe('cherry-navigation/no-raw-route-transition', () => {
  const rule = 'cherry-navigation/no-raw-route-transition';

  it.each(rawTransitionBlocked)(
    'blocks raw transition or gesture option in %s (%i diagnostic(s))',
    (code, expectedCount) => {
      const results = violations(code, rule, screenFile);
      expect(results).toHaveLength(expectedCount);
      for (const diagnostic of results) {
        expect(diagnostic).toMatchObject({
          severity: 'error',
          message: expect.stringContaining('[cherry-navigation] Do not set raw route option'),
        });
      }
    },
  );

  it.each(rawTransitionAllowed)(
    'allows unified appearance presets and non-navigation APIs in %s',
    (code) => {
      expect(violations(code, rule, screenFile)).toHaveLength(0);
    },
  );
});

describe('cherry-navigation/require-layout-appearance', () => {
  const rule = 'cherry-navigation/require-layout-appearance';

  it.each(layoutAppearanceBlocked)('blocks unconfigured Stack or raw headerShown in %s', (code) => {
    expect(violations(code, rule, layoutFile).length).toBeGreaterThan(0);
  });

  it.each(layoutAppearanceAllowed)(
    'allows useStackAppearance-derived layout presets in %s',
    (code) => {
      expect(violations(code, rule, layoutFile)).toHaveLength(0);
    },
  );
});
