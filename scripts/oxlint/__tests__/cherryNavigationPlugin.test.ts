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
  [
    "import AppStack from 'expo-router/stack'; <AppStack screenOptions={appearance.root}><AppStack.Screen name=\"a\" options={{ animation: 'fade' }} /></AppStack>;",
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
  'const appearance = useStackAppearance(); const opts = useModuleStackOptions(appearance.conversationRoot, { headerShown: false }); <Stack screenOptions={opts} />;',
  'const appearance = useStackAppearance(); const opts = useModuleStackOptions({}, appearance.conversationPushed); <Stack screenOptions={opts} />;',
  '<Stack />;',
  '<Stack screenOptions={{ headerShown: false }} />;',
  'const custom = { headerShadowVisible: false }; <Stack screenOptions={custom} />;',
  'const opts = { headerShown: false }; <Stack screenOptions={appearance.root}><Stack.Screen name="index" options={opts} /></Stack>;',
  '<Stack screenOptions={appearance.root}><Stack.Screen name="index" options={{ headerShown: false }} /></Stack>;',
  '<Tabs />;',
  '<Tabs screenOptions={{ headerShown: false }} />;',
  '<Drawer />;',
  '<Drawer screenOptions={{ headerShown: false }} />;',
  'const appearance = useStackAppearance(); <Tabs screenOptions={appearance.tabs}><Tabs.Screen name="index" options={{ headerShown: false }} /></Tabs>;',
  'const screenOptions = useSidebarDrawerScreenOptions(); <Drawer screenOptions={screenOptions}><Drawer.Screen name="(main)" options={{ headerShown: false }} /></Drawer>;',
  'const appearance = useStackAppearance(); <Tabs screenOptions={appearance.instant} />;',
  'const { instant } = useStackAppearance(); <Tabs screenOptions={instant} />;',
  "import AppTabs from 'expo-router/tabs'; <AppTabs />;",
  'const appearance = useStackAppearance(); <Stack screenOptions={appearance.root} {...{ screenOptions: { headerShown: false } }} />;',
  'const appearance = useStackAppearance(); <Stack screenOptions={appearance.root}><Stack.Screen name="index" options={({ route }) => { if (route.params) { return { headerShown: false }; } return appearance.hidden; }} /></Stack>;',
  'const appearance = useStackAppearance(); <Stack screenOptions={({ route }) => { if (route.params) { return { headerShown: false }; } return appearance.root; }} />;',
  "import AppStack from 'expo-router/stack'; <AppStack />;",
  'const appearance = useStackAppearance(); <Tabs {...(ok ? { screenOptions: appearance.tabs } : { screenOptions: appearance.instant })} />;',
  'const a = { ...useStackAppearance(), tabs: { lazy: true } }; <Tabs screenOptions={a.tabs} />;',
];

const layoutAppearanceAllowed = [
  'const appearance = useStackAppearance(); <Stack screenOptions={appearance.root}><Stack.Screen name="index" options={appearance.hidden} /></Stack>;',
  'const appearance = useStackAppearance(); <Stack screenOptions={useModuleStackOptions(appearance.form)}><Stack.Screen name="index" options={appearance.moduleStack} /></Stack>;',
  'const appearance = useStackAppearance(); <Stack screenOptions={appearance.moduleStack}><Stack.Screen name="index" options={routeOptions.headerVisibility(false)} /></Stack>;',
  'const appearance = useStackAppearance(); const rootOpts = useMemo(() => ({ ...appearance.conversationRoot }), [appearance]); const pushedOpts = useMemo(() => ({ ...appearance.conversationPushed }), [appearance]); const opts = useModuleStackOptions(rootOpts, pushedOpts); <Stack screenOptions={opts} />;',
  'const { tabs } = useStackAppearance(); <Tabs screenOptions={tabs} />;',
  'const screenOptions = useSidebarDrawerScreenOptions(); <Drawer screenOptions={screenOptions}><Drawer.Screen name="(main)" /></Drawer>;',
  'const screenOptions = useDrawerAppearance(opts); <Drawer screenOptions={screenOptions} />;',
  'import { Tabs } from \'@cherrystudio/ui/components\'; <Tabs value="a" onValueChange={fn} />;',
  "import AppTabs from 'expo-router/tabs'; const { tabs: screenOptions } = useStackAppearance(); <AppTabs screenOptions={screenOptions} />;",
  'const screenOptions = useSidebarDrawerScreenOptions(); <Drawer {...{ screenOptions }}><Drawer.Screen name="(main)" /></Drawer>;',
  'const appearance = useStackAppearance(); const getOptions = useCallback(() => appearance.tabs, [appearance]); <Tabs screenOptions={getOptions} />;',
];

const rawDestinations = [
  "router.push('/agents/new')",
  "router.replace('/settings/device-connections/scan')",
  "router.navigate({ pathname: '/settings/provider/new' })",
  "router.dismissTo('/settings/provider/catalog')",
  'router.push(`/agents/${agentId}/edit`)',
  'router.push(`${baseRoute}/scan`)',
  'router.replace(`${baseRoute}/pair`)',
  'const params = {returnTo: `${baseRoute}/${encodeURIComponent(id)}`}',
  'const href = `/settings/provider/${id}/model`',
  "const href = { pathname: '/files/[fileEntryId]' }",
  "router.push('/files/' + entryId)",
  '<Redirect href="/paintings" />',
  'const fallback = `/paintings?paintingId=${id}`',
  "const href = { pathname: '/devices/[connectionId]' }",
  "router.push('/onboarding/connection')",
];
const allowedDestinations = [
  'router.push(destinations.createAgent())',
  'router.push(destinations.scan({}, baseRoute))',
  "router.push('/agents')",
  "router.replace('/settings/provider')",
  "useMutation('DELETE', '/paintings')",
  'const key = `/files/entries/${id}`',
  "const route = pathname === '/paintings'",
  "router.push('/settings/appearance')",
  'items.push(`${folder}/${filename}`)',
];

const caseKey = (filePath: string, source: string) => `${filePath}\0${source}`;
let cached = new Map<string, LintDiagnostic[]>();

beforeAll(() => {
  const unique = new Map<string, { id: string; filePath: string; source: string }>();
  const add = (filePath: string, source: string) => {
    const id = caseKey(filePath, source);
    if (!unique.has(id)) unique.set(id, { id, filePath, source });
  };
  for (const code of [...rawDestinations, ...allowedDestinations]) add(screenFile, code);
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

describe('cherry-navigation/no-raw-destination', () => {
  const rule = 'cherry-navigation/no-raw-destination';
  it.each(rawDestinations)('rejects hand-built destination in %s', (source) => {
    expect(violations(source, rule, screenFile)).toHaveLength(1);
  });
  it.each(allowedDestinations)('allows existing data reads and other routes in %s', (source) => {
    expect(violations(source, rule, screenFile)).toHaveLength(0);
  });
  it('allows the destination owner to construct paths', () => {
    expect(
      violations(rawDestinations[0], rule, 'src/frontend/appShell/navigation/destinations.ts'),
    ).toHaveLength(0);
  });
});
