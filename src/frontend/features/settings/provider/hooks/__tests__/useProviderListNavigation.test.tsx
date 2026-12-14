import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { PROVIDER_LIST_STALE_TIME } from '../../providerListQuery';
import { useProviderListNavigation } from '../useProviderListNavigation';

const mockRouter = { prefetch: jest.fn(), push: jest.fn() };
const mockPrefetchQuery = jest.fn();
const mockApi = { get: jest.fn() };
const mockProviders = { listCatalog: jest.fn() };

jest.mock('expo-router', () => ({ useRouter: () => mockRouter }));
jest.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({ prefetchQuery: mockPrefetchQuery }),
}));
jest.mock('@/frontend/data', () => ({
  ...jest.requireActual('@/frontend/data/queryKeys'),
  useApiClient: () => mockApi,
  useBackendModule: () => mockProviders,
}));

describe('provider list navigation', () => {
  let renderer: ReactTestRenderer;
  let navigation: ReturnType<typeof useProviderListNavigation>;

  function Probe() {
    navigation = useProviderListNavigation();
    return null;
  }

  beforeEach(() => {
    jest.clearAllMocks();
    mockPrefetchQuery.mockResolvedValue(undefined);
    act(() => {
      renderer = create(<Probe />);
    });
  });

  afterEach(() => {
    act(() => renderer.unmount());
  });

  it('warms both provider list sources on press-in without preloading or opening a route', () => {
    act(() => navigation.prepareProviderList());

    expect(mockPrefetchQuery.mock.calls.map(([options]) => options.queryKey)).toEqual([
      ['/providers'],
      ['providers', 'catalog'],
    ]);
    for (const [options] of mockPrefetchQuery.mock.calls) {
      expect(options.staleTime).toBe(PROVIDER_LIST_STALE_TIME);
      options.queryFn();
    }
    expect(mockApi.get).toHaveBeenCalledWith('/providers');
    expect(mockProviders.listCatalog).toHaveBeenCalledTimes(1);
    expect(mockRouter.prefetch).not.toHaveBeenCalled();
    expect(mockRouter.push).not.toHaveBeenCalled();
  });

  it('pushes once on press without waiting for data or preloading the native screen', () => {
    mockPrefetchQuery.mockReturnValue(new Promise(() => undefined));

    act(() => {
      navigation.prepareProviderList();
      navigation.openProviderList();
    });

    expect(mockRouter.prefetch).not.toHaveBeenCalled();
    expect(mockRouter.push).toHaveBeenCalledTimes(1);
    expect(mockRouter.push).toHaveBeenCalledWith('/settings/provider');
  });
});
