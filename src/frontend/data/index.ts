/** Frontend data entry points for the in-process backend contract. */

export { BackendProvider, useBackendModule, useOptionalBackendModule } from './BackendProvider';
export { useApiClient } from './DataApiProvider';
export {
  useBackgroundExecutionStatus,
  useCache,
  useInfiniteQuery,
  useMultiplePreferences,
  useMutation,
  usePersistCache,
  usePreference,
  usePrefetchInfiniteQuery,
  useQuery,
  useReorder,
  type ReorderResource,
  type UseReorderOptions,
} from './hooks';
export { createMobileQueryClient, QueryProvider } from './QueryProvider';
export { queryKeys } from './queryKeys';
