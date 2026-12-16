import { readFileSync } from 'node:fs';
import path from 'node:path';

import { getMainTabHeaderOptions } from '../mainTabHeaderOptions';
import { NAV_DESTINATION_IDS, NAV_ROUTE_MANIFEST } from '../navRouteManifest';

let mockIsLiquidGlassAvailable = true;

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
  getRootHeaderStyle: (backgroundColor: string) => ({ backgroundColor }),
}));

describe('getMainTabHeaderOptions', () => {
  test('enables transparent Liquid Glass header and soft scroll edge effect by default', () => {
    mockIsLiquidGlassAvailable = true;

    expect(getMainTabHeaderOptions({ backgroundColor: '#fff', foregroundColor: '#000' })).toEqual({
      contentStyle: { backgroundColor: '#fff' },
      headerBackVisible: false,
      headerShadowVisible: false,
      headerStyle: { backgroundColor: '#fff' },
      headerTintColor: '#000',
      headerTransparent: true,
      scrollEdgeEffects: { top: 'soft' },
    });
  });

  test('supports opaque override while keeping automatic scroll edge effect when Liquid Glass is available', () => {
    mockIsLiquidGlassAvailable = true;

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
      headerStyle: { backgroundColor: '#fff' },
      headerTintColor: '#000',
      headerTransparent: false,
      scrollEdgeEffects: { top: 'automatic' },
    });
  });

  test('disables headerTransparent and scrollEdgeEffects when Liquid Glass is unavailable', () => {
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

  test('every titled top-level tab stack adopts getMainTabHeaderOptions and withCrossTabStackOptions', () => {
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

      expect(source).toContain('getMainTabHeaderOptions');
      expect(source).toContain('withCrossTabStackOptions');
    }
  });
});
