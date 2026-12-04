import { router } from 'expo-router';

import { finishAppSearchSession, selectAppSearchItem } from '../appSearchSession';
import { useAppSearch } from '../useAppSearch';

jest.mock('expo-router', () => ({
  router: { push: jest.fn() },
}));

describe('useAppSearch', () => {
  afterEach(() => {
    jest.clearAllMocks();
  });

  test.each(['cancelled', 'selected'] as const)(
    'uses an app-search-specific route parameter and delivers a %s outcome',
    async (type) => {
      const onSelectionStart = jest.fn();
      const outcome = useAppSearch().open(
        {
          emptyText: 'Empty',
          getAccessibilityLabel: (item: string) => item,
          keyExtractor: (item: string) => item,
          placeholder: 'Search',
          renderItem: (item: string) => item,
          search: () => ({ groups: [] }),
        },
        onSelectionStart,
      );

      expect(router.push).toHaveBeenCalledWith({
        params: { searchSessionId: expect.any(String) },
        pathname: '/search',
      });

      const searchSessionId = (
        jest.mocked(router.push).mock.calls[0]?.[0] as {
          params?: { searchSessionId?: string };
        }
      ).params?.searchSessionId;
      if (!searchSessionId) {
        throw new Error('Expected an app-search session id');
      }
      if (type === 'selected') selectAppSearchItem(searchSessionId, 'result');
      expect(onSelectionStart).toHaveBeenCalledTimes(type === 'selected' ? 1 : 0);
      finishAppSearchSession(searchSessionId);
      await expect(outcome).resolves.toEqual(
        type === 'selected' ? { type, item: 'result' } : { type },
      );
    },
  );
});
