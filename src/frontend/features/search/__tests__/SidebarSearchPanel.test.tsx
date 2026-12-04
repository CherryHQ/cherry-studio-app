import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type { AppSearchPanelProps } from '@/frontend/appShell/search';

import { SidebarSearchPanel } from '../SidebarSearchPanel';

const mockLoadPanel = jest.fn();

jest.mock('../AppSearchPanel', () => {
  mockLoadPanel();
  return { AppSearchPanel: () => null };
});

jest.mock('../SearchScreen', () => {
  throw new Error('The sidebar entry must be independent of the search route');
});

test('loads the panel only when the sidebar search renders', () => {
  const props: AppSearchPanelProps<string> = {
    request: {
      emptyText: 'No results',
      getAccessibilityLabel: (item) => item,
      keyExtractor: (item) => item,
      placeholder: 'Search',
      renderItem: () => null,
      search: () => ({ groups: [] }),
    },
    onClose: jest.fn(),
    onSelect: jest.fn(),
  };
  let renderer: ReactTestRenderer;
  expect(mockLoadPanel).not.toHaveBeenCalled();
  act(() => {
    renderer = create(<SidebarSearchPanel {...props} />);
  });
  expect(mockLoadPanel).toHaveBeenCalledTimes(1);
  act(() => renderer.unmount());
});
