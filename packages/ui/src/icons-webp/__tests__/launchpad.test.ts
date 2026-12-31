import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';

import { resolveLaunchpadIcon } from '../../icons';
import { LAUNCHPAD_ICONS, type LaunchpadIconKey } from '../launchpad';

const sourceDir = join(process.cwd(), 'packages/ui/icons/launchpad');
const webpRoot = join(process.cwd(), 'packages/ui/src/icons-webp/launchpad');

const EXPECTED_CORNER_RGB: Record<
  LaunchpadIconKey,
  { dark: [number, number, number]; light: [number, number, number] }
> = {
  'builtin-tools': { light: [235, 245, 255], dark: [32, 45, 61] },
  devices: { light: [239, 234, 255], dark: [40, 34, 64] },
  drawings: { light: [255, 246, 229], dark: [55, 48, 36] },
  files: { light: [255, 247, 214], dark: [57, 51, 33] },
  marketplace: { light: [233, 250, 241], dark: [33, 55, 45] },
  'mini-apps': { light: [242, 237, 255], dark: [48, 41, 64] },
  plugins: { light: [255, 240, 233], dark: [58, 44, 39] },
};

async function readCornerRgb(assetPath: string): Promise<[number, number, number]> {
  const { data } = await sharp(assetPath).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return [data[0] ?? 0, data[1] ?? 0, data[2] ?? 0];
}

describe('launchpad WebP icon registry', () => {
  test('keeps generated keys aligned with launchpad SVG sources', () => {
    const svgKeys = readdirSync(sourceDir)
      .filter((fileName) => fileName.endsWith('.svg'))
      .map((fileName) => fileName.replace(/\.svg$/, ''))
      .sort();

    expect(Object.keys(LAUNCHPAD_ICONS).sort()).toEqual(svgKeys);
  });

  test('resolves kebab-case and camelCase launchpad icon ids', () => {
    expect(resolveLaunchpadIcon('mini-apps')).toBe(LAUNCHPAD_ICONS['mini-apps']);
    expect(resolveLaunchpadIcon('miniApps')).toBe(LAUNCHPAD_ICONS['mini-apps']);
    expect(resolveLaunchpadIcon('builtin-tools')).toBe(LAUNCHPAD_ICONS['builtin-tools']);
    expect(resolveLaunchpadIcon('builtinTools')).toBe(LAUNCHPAD_ICONS['builtin-tools']);
    expect(resolveLaunchpadIcon('drawings')).toBe(LAUNCHPAD_ICONS.drawings);
  });

  test.each(Object.entries(EXPECTED_CORNER_RGB) as [LaunchpadIconKey, (typeof EXPECTED_CORNER_RGB)[LaunchpadIconKey]][])(
    'renders distinct light and dark backgrounds for %s',
    async (key, expected) => {
      const [lightRgb, darkRgb] = await Promise.all([
        readCornerRgb(join(webpRoot, 'light', `${key}.webp`)),
        readCornerRgb(join(webpRoot, 'dark', `${key}.webp`)),
      ]);

      expect(lightRgb).toEqual(expected.light);
      expect(darkRgb).toEqual(expected.dark);
    },
  );
});
