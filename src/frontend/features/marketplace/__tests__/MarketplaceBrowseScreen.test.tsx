import type { ReactNode } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { MarketplaceBrowseScreen } from '../MarketplaceBrowseScreen';

const mockFetchNextPage = jest.fn();
const mockUseSkillDiscovery = jest.fn();
let mockParams: { id?: string; kind?: string; query?: string } = {
  id: 'cherryin',
  kind: 'skills',
  query: '',
};

jest.mock('expo-router', () => ({
  useLocalSearchParams: () => mockParams,
}));

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ i18n: { language: 'en-US' }, t: (key: string) => key }),
}));

jest.mock('@cherrystudio/ui/components', () => {
  const { createElement } = jest.requireActual('react');
  return {
    Button: (props: object) => createElement('Button', props),
    Catalog: {
      Pagination: ({ children }: { children?: ReactNode }) =>
        createElement('CatalogPagination', null, children),
    },
    ContentState: {
      Empty: () => null,
      Error: () => null,
      Loading: () => null,
    },
    EmptyIllustration: () => null,
    Spinner: () => null,
  };
});

jest.mock('@cherrystudio/ui/layout', () => ({
  PageContainer: ({ children }: { children?: ReactNode }) => children,
}));

jest.mock('@/frontend/appShell/header', () => ({
  RouteHeader: () => null,
}));

jest.mock('@/frontend/components/InlineSearch', () => {
  const { createElement } = jest.requireActual('react');
  return {
    InlineSearch: (props: object) => createElement('InlineSearch', props),
    useInlineSearch: () => ({ isFiltering: false, query: '', results: [], setQuery: jest.fn() }),
  };
});

jest.mock('@/frontend/data/agentTemplates', () => ({
  useAgentTemplateCatalog: () => ({
    catalog: null,
    error: null,
    isLoading: false,
    refetch: jest.fn(),
  }),
}));

jest.mock('../components/MarketplaceList', () => {
  const { createElement } = jest.requireActual('react');
  return {
    MarketplaceList: (props: object) => createElement('MarketplaceList', props),
  };
});

jest.mock('../skills/MarketplaceSkills', () => {
  const { createElement } = jest.requireActual('react');
  return {
    SKILL_SOURCE_TITLES: { cherryin: 'CherryIN', 'skills-sh': 'skills.sh' },
    SkillDiscoveryState: (props: object) => createElement('SkillDiscoveryState', props),
  };
});

jest.mock('../skills/useSkillDiscovery', () => {
  const actual = jest.requireActual('../skills/useSkillDiscovery');
  return {
    ...actual,
    useSkillDiscovery: (...args: unknown[]) => mockUseSkillDiscovery(...args),
  };
});

describe('MarketplaceBrowseScreen', () => {
  let renderer: ReactTestRenderer | undefined;

  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    mockParams = { id: 'cherryin', kind: 'skills', query: '' };
    mockUseSkillDiscovery.mockReturnValue({
      entries: [{ key: 'skill-1', title: 'Skill 1' }],
      hasQuery: false,
      query: {
        fetchNextPage: mockFetchNextPage,
        hasNextPage: true,
        isFetchNextPageError: false,
        isFetching: false,
        isFetchingNextPage: false,
      },
    });
  });

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
    jest.useRealTimers();
  });

  test('debounces and trims SkillSourceList queries and pauses pagination while settling', () => {
    act(() => {
      renderer = create(<MarketplaceBrowseScreen />);
    });

    expect(mockUseSkillDiscovery).toHaveBeenLastCalledWith('cherryin', '');
    const search = () => renderer!.root.findByType('InlineSearch' as never);
    const list = () => renderer!.root.findByType('MarketplaceList' as never);

    // Typing a link with leading spaces settles after 300ms with trimmed text; stale entries and paging pause meanwhile.
    act(() => search().props.onChangeText('   https://github.com/org/skill  '));
    expect(mockUseSkillDiscovery).toHaveBeenLastCalledWith('cherryin', '');
    expect(list().props.entries).toEqual([]);
    expect(list().props.empty.props.isSettling).toBe(true);
    act(() => list().props.onEndReached());
    expect(mockFetchNextPage).not.toHaveBeenCalled();

    act(() => {
      jest.advanceTimersByTime(300);
    });
    expect(mockUseSkillDiscovery).toHaveBeenLastCalledWith(
      'cherryin',
      'https://github.com/org/skill',
    );
    expect(list().props.entries).toEqual([{ key: 'skill-1', title: 'Skill 1' }]);
    expect(list().props.empty.props.isSettling).toBe(false);
    act(() => list().props.onEndReached());
    expect(mockFetchNextPage).toHaveBeenCalledTimes(1);

    // Whitespace-only input immediately restores the default trending query.
    act(() => search().props.onChangeText('   '));
    expect(mockUseSkillDiscovery).toHaveBeenLastCalledWith('cherryin', '');
  });

  test('routes legacy /skills/browse links without kind to SkillSourceList', () => {
    mockParams = { id: 'skills-sh', query: 'git' };
    act(() => {
      renderer = create(<MarketplaceBrowseScreen />);
    });

    expect(mockUseSkillDiscovery).toHaveBeenLastCalledWith('skills-sh', 'git');
    expect(renderer!.root.findByType('InlineSearch' as never).props.value).toBe('git');
  });
});
