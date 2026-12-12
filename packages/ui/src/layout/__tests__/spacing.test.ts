import { layoutSpacing } from '@cherrystudio/ui/layout';

jest.mock('heroui-native/utils', () => ({ cn: jest.requireActual('tailwind-merge').twMerge }));

it('exposes the numeric spacing contract for native layout styles', () => {
  expect(layoutSpacing).toEqual({
    compactGap: 8,
    itemGap: 12,
    pageGutter: 16,
    sheetGutter: 20,
    sectionGap: 24,
    listTopPadding: 8,
    listBottomPadding: 24,
  });
});
