import { EdgeGuard } from '@ui/materials/edge-guard';

import { Toolbar } from '..';

jest.mock('@ui/materials/glass-capability', () => ({ supportsLiquidGlass: () => false }));

test('uses the shared toolbar surface when native glass is unavailable', () => {
  expect(Toolbar.iosOptions.headerBackground).toBe(EdgeGuard.Toolbar);
});
