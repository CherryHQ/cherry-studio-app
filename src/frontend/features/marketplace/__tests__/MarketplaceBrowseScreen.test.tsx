import type { ReactNode } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { MarketplaceBrowseScreen } from '../browse';

const mockRefreshCherryin = jest.fn();
const mockRefreshPopular = jest.fn();
const mockRefetchLink = jest.fn();
const mockRefetchSkillsShSearch = jest.fn();
const mockUseCherryinSkillCatalog = jest.fn();
const mockUseSkillsShPopularCatalog = jest.fn();
const mockUseSkillsShSearch = jest.fn();
const mockUseSkillLinkResolution = jest.fn();

let mockParams: { category?: string; id?: string; kind?: string; query?: string } = {
  id: 'cherryin',
  kind: 'skills',
  query: '',
};

jest.mock('expo-router', () => ({
  useLocalSearchParams: () => mockParams,
  useRouter: () => ({ push: jest.fn() }),
}));

jest.mock('@/frontend/i18n', () => ({
  useI18n: () => ({ format: {}, locale: 'en-US', t: (key: string) => key }),
}));

jest.mock('@cherrystudio/ui/components', () => {
  const { createElement } = jest.requireActual('react');
  return {
    Catalog: {
      Retry: (props: { children?: ReactNode; label: string; onPress: () => void }) =>
        createElement('CatalogRetry', props, props.children),
    },
    ContentState: {
      Empty: () => null,
      Error: () => null,
      Loading: () => null,
    },
    EmptyIllustration: () => null,
  };
});

jest.mock('@cherrystudio/ui/layout', () => ({
  PageContainer: ({ children }: { children?: ReactNode }) => children,
}));

jest.mock('@/frontend/appShell/header', () => {
  const { createElement } = jest.requireActual('react');
  return {
    RouteHeader: (props: object) => createElement('RouteHeader', props),
  };
});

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
    SkillCatalogState: (props: object) => createElement('SkillCatalogState', props),
  };
});

jest.mock('../skills/useSkillDiscovery', () => {
  const actual = jest.requireActual('../skills/useSkillDiscovery');
  return {
    ...actual,
    useCherryinSkillCatalog: (...args: unknown[]) => mockUseCherryinSkillCatalog(...args),
    useSkillLinkResolution: (...args: unknown[]) => mockUseSkillLinkResolution(...args),
    useSkillsShPopularCatalog: (...args: unknown[]) => mockUseSkillsShPopularCatalog(...args),
    useSkillsShSearch: (...args: unknown[]) => mockUseSkillsShSearch(...args),
  };
});

const cherryinSkills = [
  ...Array.from({ length: 5 }, (_, index) => ({
    author: 'CherryIN',
    description: { en: `Design helper ${index}`, zh: null },
    domain: 'Design',
    downloads: 100 - index,
    githubRepoUrl: 'https://github.com/anthropics/skills',
    hasPackage: true,
    icon: null,
    id: `design-${index}`,
    mobileSupport: 'supported' as const,
    name: { en: `Design Skill ${index}`, zh: null },
    packageSize: 1024,
    sourceUrl: null,
    tags: ['design'],
    version: '1.0.0',
  })),
  {
    author: 'CherryIN',
    description: { en: 'Docs helper', zh: null },
    domain: 'Documentation',
    downloads: 200,
    githubRepoUrl: null,
    hasPackage: true,
    icon: 'book-open',
    id: 'docs-1',
    mobileSupport: 'supported' as const,
    name: { en: 'Docs Skill', zh: null },
    packageSize: 1024,
    sourceUrl: null,
    tags: ['docs'],
    version: '1.0.0',
  },
];

describe('MarketplaceBrowseScreen', () => {
  let renderer: ReactTestRenderer | undefined;

  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    mockParams = { id: 'cherryin', kind: 'skills', query: '' };
    mockUseCherryinSkillCatalog.mockReturnValue({
      error: null,
      isLoading: false,
      isRefreshing: false,
      items: cherryinSkills,
      refresh: mockRefreshCherryin,
    });
    mockUseSkillsShPopularCatalog.mockReturnValue({
      error: null,
      isLoading: false,
      isRefreshing: false,
      items: [
        {
          name: 'find-skills',
          source: 'vercel-labs/skills',
          url: 'https://skills.sh/vercel-labs/skills/find-skills',
        },
      ],
      refresh: mockRefreshPopular,
    });
    mockUseSkillsShSearch.mockReturnValue({
      error: null,
      isLoading: false,
      items: [{ name: 'git-skill', source: 'o/r', url: 'https://skills.sh/o/r/git-skill' }],
      refetch: mockRefetchSkillsShSearch,
    });
    mockUseSkillLinkResolution.mockReturnValue({
      entries: [{ key: 'https://github.com/org/skill', kind: 'skill', title: 'Remote Skill' }],
      error: null,
      isLoading: false,
      refetch: mockRefetchLink,
    });
  });

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
    jest.useRealTimers();
  });

  test('filters CherryIN skills by category locally and settles pasted links before resolving', () => {
    mockParams = { category: 'Design', id: 'cherryin', kind: 'skills', query: '' };
    act(() => {
      renderer = create(<MarketplaceBrowseScreen />);
    });

    expect(renderer!.root.findByType('RouteHeader' as never).props.title).toBe(
      'marketplace.skillCategory.design',
    );
    const search = () => renderer!.root.findByType('InlineSearch' as never);
    const list = () => renderer!.root.findByType('MarketplaceList' as never);

    expect(list().props.entries).toHaveLength(5);
    expect(list().props.entries[0]).toMatchObject({
      domain: 'Design',
      githubRepoUrl: 'https://github.com/anthropics/skills',
      title: 'Design Skill 0',
    });

    // Local keyword filtering runs immediately without waiting for debounce.
    act(() => search().props.onChangeText('Skill 2'));
    expect(list().props.entries.map((entry: { title: string }) => entry.title)).toEqual([
      'Design Skill 2',
    ]);

    // Pasting a URL enters link resolution and waits 300ms for the trimmed link to settle.
    act(() => search().props.onChangeText('   https://github.com/org/skill  '));
    expect(mockUseSkillLinkResolution).toHaveBeenLastCalledWith('');
    expect(list().props.entries).toEqual([]);
    expect(list().props.empty.props.isLoading).toBe(true);

    act(() => {
      jest.advanceTimersByTime(300);
    });
    expect(mockUseSkillLinkResolution).toHaveBeenLastCalledWith('https://github.com/org/skill');
    expect(list().props.entries).toEqual([
      { key: 'https://github.com/org/skill', kind: 'skill', title: 'Remote Skill' },
    ]);
  });

  test('routes legacy /skills/browse links without kind to skills.sh search', () => {
    mockParams = { id: 'skills-sh', query: 'git' };
    act(() => {
      renderer = create(<MarketplaceBrowseScreen />);
    });

    expect(renderer!.root.findByType('InlineSearch' as never).props.value).toBe('git');
    expect(mockUseSkillsShSearch).toHaveBeenLastCalledWith('git', true);
    expect(renderer!.root.findByType('MarketplaceList' as never).props.entries).toHaveLength(1);
  });
});
