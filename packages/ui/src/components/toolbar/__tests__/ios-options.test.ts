import { Toolbar } from '..';
import { EdgeGuard } from '../../../materials/edge-guard';

jest.mock('../../../materials/glass-capability', () => ({ supportsLiquidGlass: () => false }));

test('uses the shared toolbar surface when native glass is unavailable', () => {
  expect(Toolbar.iosOptions.headerBackground).toBe(EdgeGuard.Toolbar);
});
