import { readFileSync } from 'node:fs';
import path from 'node:path';

import { getMainTabHeaderOptions } from '../mainTabHeaderOptions';
import { NAV_DESTINATION_IDS, NAV_ROUTE_MANIFEST } from '../navRouteManifest';

let mockIsLiquidGlassAvailable = true;
let mockRootHeaderStyle: (backgroundColor: string) => { backgroundColor: string } | undefined = (
  backgroundColor,
) => ({ backgroundColor });

jest.mock('@/frontend/utils/constants', () => ({
  get isLiquidGlassAvailable() {
    return mockIsLiquidGlassAvailable;
  },
}));

jest.mock('@/frontend/appShell/header', () => ({
  headerScreenOptions: {
    headerBackVisible: false,
    headerShadowVisible: false,
  },
}));

jest.mock('@/frontend/appShell/navigation', () => ({
  getRootHeaderStyle: (backgroundColor: string) => mockRootHeaderStyle(backgroundColor),
}));

const MULTI_SCREEN_STACK_ROUTES = new Set(['agents', 'plugins', 'skills', 'devices']);

describe('getMainTabHeaderOptions', () => {
  beforeEach(() => {
    mockIsLiquidGlassAvailable = true;
    mockRootHeaderStyle = (backgroundColor) => ({ backgroundColor });
  });

  test('enables transparent Liquid Glass header and soft scroll edge effect on iOS', () => {
    mockIsLiquidGlassAvailable = true;
    mockRootHeaderStyle = () => undefined;

    expect(getMainTabHeaderOptions({ backgroundColor: '#fff', foregroundColor: '#000' })).toEqual({
      contentStyle: { backgroundColor: '#fff' },
      headerBackVisible: false,
      headerShadowVisible: false,
      headerStyle: undefined,
      headerTintColor: '#000',
      headerTransparent: true,
      scrollEdgeEffects: { top: 'soft' },
    });
  });

  test('supports opaque override while keeping automatic scroll edge effect when Liquid Glass is available', () => {
    mockIsLiquidGlassAvailable = true;
    mockRootHeaderStyle = () => undefined;

    expect(
      getMainTabHeaderOptions({
        backgroundColor: '#fff',
        foregroundColor: '#000',
        opaque: true,
      }),
    ).toEqual({
      contentStyle: { backgroundColor: '#fff' },
      headerBackVisible: false,
      headerShadowVisible: false,
      headerStyle: undefined,
      headerTintColor: '#000',
      headerTransparent: false,
      scrollEdgeEffects: { top: 'automatic' },
    });
  });

  test('uses solid headerStyle and disables headerTransparent and scrollEdgeEffects when Liquid Glass is unavailable', () => {
    mockIsLiquidGlassAvailable = false;

    expect(getMainTabHeaderOptions({ backgroundColor: '#111', foregroundColor: '#eee' })).toEqual({
      contentStyle: { backgroundColor: '#111' },
      headerBackVisible: false,
      headerShadowVisible: false,
      headerStyle: { backgroundColor: '#111' },
      headerTintColor: '#eee',
      headerTransparent: false,
      scrollEdgeEffects: undefined,
    });
  });

  test('every titled top-level tab stack calls getMainTabHeaderOptions with cross-tab options and opaque child defaults', () => {
    const repoRoot = path.resolve(__dirname, '../../../../..');
    const titledDestinations = NAV_DESTINATION_IDS.filter(
      (id) => id !== 'chat' && id !== 'settings',
    );

    expect(titledDestinations.length).toBe(7);

    for (const id of titledDestinations) {
      const stackRoute = NAV_ROUTE_MANIFEST[id].stackRoute;
      const layoutPath = path.join(
        repoRoot,
        'src/app/(drawer)/(content)/(main)/(tabs)',
        stackRoute,
        '_layout.tsx',
      );
      const source = readFileSync(layoutPath, 'utf8');

      expect(source).toContain('getMainTabHeaderOptions(');
      expect(source).toContain('withCrossTabStackOptions(');
      if (MULTI_SCREEN_STACK_ROUTES.has(stackRoute)) {
        expect(source).toContain('opaque: true');
      }
    }
  });
});
