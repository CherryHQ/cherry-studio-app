import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { FloatingDragOverlay } from '../FloatingDragOverlay';

const mockUseNavigationShellLayout = jest.fn(() => ({ pinnedTabs: [] }));
const mockRenderDrag = jest.fn();

jest.mock('../state', () => ({
  useNavigationShellInteraction: () => ({ dragState: null, dragPosition: null }),
  useNavigationShellLayout: () => mockUseNavigationShellLayout(),
}));
jest.mock('../NavIcon', () => ({ NavIcon: () => null }));
jest.mock('@cherrystudio/ui/components', () => ({
  NavigationDock: {
    Drag: () => {
      mockRenderDrag();
      return null;
    },
  },
}));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

test('skips layout and the animated preview without an active drag', () => {
  let renderer: ReactTestRenderer | undefined;
  act(() => {
    renderer = create(<FloatingDragOverlay />);
  });

  expect(renderer!.toJSON()).toBeNull();
  expect(mockUseNavigationShellLayout).not.toHaveBeenCalled();
  expect(mockRenderDrag).not.toHaveBeenCalled();
  act(() => renderer?.unmount());
});
