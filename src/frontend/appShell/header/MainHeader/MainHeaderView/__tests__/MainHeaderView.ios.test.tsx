import { EdgeGuard } from '@cherrystudio/ui/materials';

import { mainHeaderScreenOptions } from '../MainHeaderView.ios';
jest.mock('@cherrystudio/ui/materials', () => ({ EdgeGuard: { Toolbar: () => null } }));
jest.mock('expo-router', () => ({}));
jest.mock('@/frontend/appShell/layout', () => ({}));
jest.mock('@/frontend/utils/constants', () => ({ isLiquidGlassAvailable: false }));
jest.mock('../../../components/HeaderAction', () => ({}));
jest.mock('../../MainHeaderAgentLabel', () => ({}));
jest.mock('../../useMainHeaderActions', () => ({}));

test('uses the shared toolbar surface when native glass is unavailable', () => {
  expect(mainHeaderScreenOptions.headerBackground).toBe(EdgeGuard.Toolbar);
});
