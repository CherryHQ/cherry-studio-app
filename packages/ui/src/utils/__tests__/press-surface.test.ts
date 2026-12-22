import { readFileSync } from 'node:fs';
import path from 'node:path';

import { PRESS_SURFACE_INSET_PX, pressSurface } from '../press-surface';

const stylesDir = path.resolve(__dirname, '../../../../design-tokens/src/styles');

function parseDesignTokenRadii(): Record<string, number> {
  const shadcnCss = readFileSync(path.join(stylesDir, 'shadcn.css'), 'utf8');
  const nativeCss = readFileSync(path.join(stylesDir, 'native.css'), 'utf8');
  const baseMatch = /--radius:\s*([\d.]+)rem;/.exec(shadcnCss);
  if (!baseMatch) throw new Error('Expected --radius rem declaration in shadcn.css');
  const basePx = Number(baseMatch[1]) * 16;

  const radii: Record<string, number> = { lg: basePx };
  for (const match of nativeCss.matchAll(
    /--radius-([a-z0-9]+):\s*calc\(var\(--radius\)\s*\*\s*([\d.]+)\);/g,
  )) {
    radii[match[1]] = Number((basePx * Number(match[2])).toFixed(4));
  }
  return radii;
}

function radiusStepFromClassName(className: string): string | undefined {
  return /\brounded-([a-z0-9]+)\b/.exec(className)?.[1];
}

describe('pressSurface concentric radius specification', () => {
  const tokenRadii = parseDesignTokenRadii();

  it.each(['menu', 'panel', 'card'] as const)(
    'keeps %s inner radius concentric with its outer radius and 6px inset',
    (tier) => {
      const spec = pressSurface[tier];
      const outerStep = radiusStepFromClassName(spec.outerRadiusClassName);
      const itemStep = radiusStepFromClassName(spec.itemRadiusClassName);

      expect(outerStep).toBeDefined();
      expect(itemStep).toBeDefined();
      expect(outerStep).not.toBe('none');
      expect(itemStep).not.toBe('none');
      expect(spec.outerRadiusClassName).toContain('border-continuous');
      expect(spec.itemRadiusClassName).toContain('border-continuous');
      expect(spec.containerPaddingClassName).toBe('p-1.5');
      expect(spec.insetPx).toBe(PRESS_SURFACE_INSET_PX.framed);

      // Numeric specs must stay synced with packages/design-tokens/src/styles/native.css.
      expect(spec.outerRadiusPx).toBeCloseTo(tokenRadii[outerStep!], 4);
      expect(spec.itemRadiusPx).toBeCloseTo(tokenRadii[itemStep!], 4);

      const concentricTarget = spec.outerRadiusPx - spec.insetPx;
      expect(spec.itemRadiusPx).toBeGreaterThan(0);
      expect(spec.itemRadiusPx).toBeLessThanOrEqual(concentricTarget);
      expect(Math.abs(concentricTarget - spec.itemRadiusPx)).toBeLessThanOrEqual(0.5);
    },
  );

  it('keeps unframed list rows inset and rounded with continuous corners', () => {
    const step = radiusStepFromClassName(pressSurface.list.itemRadiusClassName);
    expect(step).toBe('xl');
    expect(pressSurface.list.itemRadiusClassName).toContain('border-continuous');
    expect(pressSurface.list.itemRadiusPx).toBeCloseTo(tokenRadii[step!], 4);
    expect(pressSurface.list.insetX).toBeGreaterThan(0);
    expect(pressSurface.list.insetY).toBeGreaterThan(0);
    expect(pressSurface.list.itemInsetClassName).toBe('px-2 py-0.5');
  });
});
