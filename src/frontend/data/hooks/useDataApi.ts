import {
  type InfiniteData,
  keepPreviousData,
  type QueryClient,
  type UseQueryOptions,
  useQueryClient,
  useInfiniteQuery as useTanStackInfiniteQuery,
  useMutation as useTanStackMutation,
  useQuery as useTanStackQuery,
} from '@tanstack/react-query';
import { useCallback, useMemo } from 'react';

import {
  type ApiPath,
  type ParamsForPath,
  type QueryParamsForPath,
  resolveTemplate,
  type ResponseForPath,
  type TemplateApiPaths,
} from '@/shared/data/api/paths';
import type {
  ApiClient,
  HttpMethod,
  MethodsForPath,
  OptionsArgs,
  PathsForMethod,
  QueryOption,
  RequestOptions,
  CursorPaginationResponse,
  InferPaginationMode,
} from '@/shared/data/api/types';

import { useApiClient } from '../DataApiProvider';
import { afterCatalogWrite } from '../providers/catalogChanges';

type DataApiQueryKey = readonly [string] | readonly [string, unknown];
type MutationMethod = 'DELETE' | 'PATCH' | 'POST' | 'PUT';

export type ParamsOption<
  TPath extends string,
  TMethod extends string,
> = TPath extends TemplateApiPaths
  ? [ParamsForPath<TPath, TMethod>] extends [never]
    ? { params?: never }
    : { params: ParamsForPath<TPath, TMethod> }
  : { params?: never };

export type TriggerArgs<TPath extends ApiPath, TMethod extends MutationMethod> = ParamsOption<
  TPath,
  TMethod
> &
  RequestOptions<TPath, TMethod>;

type RefreshContext<TPath extends ApiPath, TMethod extends MutationMethod> = {
  args: TriggerArgs<TPath, TMethod> | undefined;
  result: ResponseForPath<TPath, TMethod>;
};

type RefreshOption<TPath extends ApiPath, TMethod extends MutationMethod> =
  | readonly string[]
  | ((context: RefreshContext<TPath, TMethod>) => readonly string[]);

/**
 * react-query merges options as `{...clientDefaults, ...options}`, so passing an explicit
 * `staleTime: undefined` *overrides* the client default (see `createMobileQueryClient`) and
 * leaves the query permanently stale — every observer that mounts refetches. Forward query
 * overrides only when a caller actually set them, so unset callers inherit the client defaults.
 */
function callerQueryOverrides(options?: {
  gcTime?: number;
  refetchOnMount?: boolean | 'always';
  retry?: UseQueryOptions['retry'];
  staleTime?: number;
}) {
  return {
    ...(options?.gcTime === undefined ? {} : { gcTime: options.gcTime }),
    ...(options?.refetchOnMount === undefined ? {} : { refetchOnMount: options.refetchOnMount }),
    ...(options?.retry === undefined ? {} : { retry: options.retry }),
    ...(options?.staleTime === undefined ? {} : { staleTime: options.staleTime }),
  };
}

export function useQuery<TPath extends PathsForMethod<'GET'>>(
  path: TPath,
  ...[options]: OptionsArgs<
    ParamsOption<TPath, 'GET'> &
      QueryOption<TPath> & {
        enabled?: boolean;
        /** Keep the previous key's data on screen while the new key loads. */
        keepPreviousData?: boolean;
        /** Group a related read under the same invalidation path. */
        queryKey?: DataApiQueryKey;
        /**
         * Poll while mounted. A function form receives the latest data and returns
         * the next delay, or `false` to stop (e.g. once a job reaches a terminal
         * status).
         */
        refetchInterval?:
          | number
          | ((data: ResponseForPath<TPath, 'GET'> | undefined) => number | false);
        retry?: UseQueryOptions['retry'];
        staleTime?: number;
      }
  >
) {
  const dataApi = useApiClient();
  const enabled = options?.enabled !== false;
  const resolvedPath = resolveTemplate(
    path,
    options?.params as Record<string, string | number> | undefined,
  );
  const query = options?.query;
  const refetchInterval = options?.refetchInterval;
  const result = useTanStackQuery<ResponseForPath<TPath, 'GET'>, Error>({
    enabled,
    placeholderData: options?.keepPreviousData ? keepPreviousData : undefined,
    queryFn: () => request<TPath, 'GET'>(dataApi, 'GET', resolvedPath, { query }),
    queryKey: options?.queryKey ?? buildQueryKey(resolvedPath, query),
    ...(refetchInterval === undefined
      ? {}
      : {
          refetchInterval:
            typeof refetchInterval === 'function'
              ? (tanStackQuery: { state: { data?: ResponseForPath<TPath, 'GET'> } }) =>
                  refetchInterval(tanStackQuery.state.data)
              : refetchInterval,
        }),
    // Committed local changes invalidate these queries through DataApiProvider.
    refetchOnWindowFocus: false,
    ...callerQueryOverrides(options),
  });

  return {
    data: result.data,
    error: result.error ?? undefined,
    isError: result.isError,
    isLoading: result.isLoading,
    isPending: result.isPending,
    isPlaceholderData: result.isPlaceholderData,
    isSuccess: result.isSuccess,
    isRefreshing: result.isFetching && !result.isLoading,
    refetch: result.refetch,
  };
}

export function useMutation<
  TPath extends ApiPath,
  TMethod extends MutationMethod & MethodsForPath<TPath>,
  TContext = unknown,
>(
  method: TMethod,
  path: TPath,
  options?: {
    onError?: (
      error: Error,
      variables: TriggerArgs<TPath, TMethod> | undefined,
      context: TContext | undefined,
    ) => Promise<void> | void;
    /** Runs before the mutation request; its return value becomes the context passed to the other callbacks. */
    onMutate?: (variables: TriggerArgs<TPath, TMethod> | undefined) => Promise<TContext> | TContext;
    onSettled?: (
      data: ResponseForPath<TPath, TMethod> | undefined,
      error: Error | null,
      variables: TriggerArgs<TPath, TMethod> | undefined,
      context: TContext | undefined,
    ) => Promise<void> | void;
    onSuccess?: (
      data: ResponseForPath<TPath, TMethod>,
      variables: TriggerArgs<TPath, TMethod> | undefined,
      context: TContext,
    ) => Promise<void> | void;
    refresh?: RefreshOption<TPath, TMethod>;
    /** Serialize mutations that belong to the same resource, including across mounts. */
    scopeId?: string;
  },
) {
  const dataApi = useApiClient();
  const queryClient = useQueryClient();
  const mutation = useTanStackMutation<
    ResponseForPath<TPath, TMethod>,
    Error,
    TriggerArgs<TPath, TMethod> | undefined,
    TContext
  >({
    ...(options?.scopeId ? { scope: { id: options.scopeId } } : {}),
    mutationFn: (args) => {
      const resolvedPath = resolveTemplate(
        path,
        args?.params as Record<string, string | number> | undefined,
      );
      const write = request<TPath, TMethod>(dataApi, method, resolvedPath, args);
      return /^\/(?:models|providers)(?:\/|$)/.test(path)
        ? afterCatalogWrite(queryClient, write)
        : write;
    },
    onError: (error, variables, context) => options?.onError?.(error, variables, context),
    onMutate: options?.onMutate,
    onSettled: (data, error, variables, context) =>
      options?.onSettled?.(data, error, variables, context),
    onSuccess: async (result, args, context) => {
      const refresh = options?.refresh;
      if (refresh) {
        const paths = typeof refresh === 'function' ? refresh({ args, result }) : refresh;
        await invalidatePaths(queryClient, paths);
      }
      await options?.onSuccess?.(result, args, context);
    },
  });
  const mutateAsync = mutation.mutateAsync;
  const trigger = useCallback(
    (...[args]: OptionsArgs<TriggerArgs<TPath, TMethod>>) => mutateAsync(args),
    [mutateAsync],
  );

  return {
    error: mutation.error ?? undefined,
    isLoading: mutation.isPending,
    trigger,
  };
}

type CursorPaginatedPath<TPath extends ApiPath> =
  'cursor' extends InferPaginationMode<ResponseForPath<TPath, 'GET'>> ? TPath : never;

type CursorOptions<TPath extends ApiPath> = ParamsOption<TPath, 'GET'> &
  QueryOption<TPath, Omit<QueryParamsForPath<TPath, 'GET'>, 'cursor' | 'limit'>>;

export function useInfiniteQuery<TPath extends PathsForMethod<'GET'>>(
  path: CursorPaginatedPath<TPath>,
  ...[options]: OptionsArgs<
    CursorOptions<TPath> & {
      enabled?: boolean;
      gcTime?: number;
      keepPreviousData?: boolean;
      limit?: number;
      refetchOnMount?: boolean | 'always';
      retry?: boolean | number;
      staleTime?: number;
    }
  >
) {
  const dataApi = useApiClient();
  const queryClient = useQueryClient();
  const enabled = options?.enabled !== false;
  const limit = options?.limit ?? 10;
  const resolvedPath = resolveTemplate(
    path,
    options?.params as Record<string, string | number> | undefined,
  );
  const query = options?.query;
  const queryKey = buildQueryKey(resolvedPath, { ...query, limit });
  const result = useTanStackInfiniteQuery<
    ResponseForPath<TPath, 'GET'>,
    Error,
    InfiniteData<ResponseForPath<TPath, 'GET'>, string | undefined>,
    DataApiQueryKey,
    string | undefined
  >({
    enabled,
    getNextPageParam: (lastPage) => (lastPage as CursorPaginationResponse<unknown>).nextCursor,
    initialPageParam: undefined,
    placeholderData: options?.keepPreviousData ? keepPreviousData : undefined,
    queryFn: ({ pageParam }) =>
      request<TPath, 'GET'>(dataApi, 'GET', resolvedPath, {
        query: {
          ...query,
          cursor: pageParam,
          limit,
        },
      }),
    queryKey,
    refetchOnWindowFocus: false,
    ...callerQueryOverrides(options),
  });
  const pages = useMemo(() => result.data?.pages ?? [], [result.data?.pages]);
  const fetchNextPage = result.fetchNextPage;
  const loadNext = useCallback(async () => {
    if (result.hasNextPage && !result.isFetchingNextPage) {
      await fetchNextPage();
    }
  }, [fetchNextPage, result.hasNextPage, result.isFetchingNextPage]);
  const reset = useCallback(() => {
    queryClient.setQueryData<InfiniteData<ResponseForPath<TPath, 'GET'>, string | undefined>>(
      queryKey,
      (data) =>
        data ? { pageParams: data.pageParams.slice(0, 1), pages: data.pages.slice(0, 1) } : data,
    );
  }, [queryClient, queryKey]);

  return {
    error: result.error ?? undefined,
    hasNext: Boolean(result.hasNextPage),
    isLoading: result.isLoading,
    isLoadingMore: result.isFetchingNextPage,
    isPlaceholderData: result.isPlaceholderData,
    isRefreshing: result.isFetching && !result.isLoading,
    loadNext,
    pages,
    refresh: result.refetch,
    reset,
  };
}

export function usePrefetchInfiniteQuery() {
  const dataApi = useApiClient();
  const queryClient = useQueryClient();

  return useCallback(
    <TPath extends PathsForMethod<'GET'>>(
      path: CursorPaginatedPath<TPath>,
      ...[options]: OptionsArgs<
        CursorOptions<TPath> & {
          limit?: number;
          staleTime?: number;
        }
      >
    ) => {
      const limit = options?.limit ?? 10;
      const resolvedPath = resolveTemplate(
        path,
        options?.params as Record<string, string | number> | undefined,
      );
      const query = options?.query;

      return queryClient.prefetchInfiniteQuery<
        ResponseForPath<TPath, 'GET'>,
        Error,
        InfiniteData<ResponseForPath<TPath, 'GET'>, string | undefined>,
        DataApiQueryKey,
        string | undefined
      >({
        getNextPageParam: (lastPage: ResponseForPath<TPath, 'GET'>) =>
          (lastPage as CursorPaginationResponse<unknown>).nextCursor,
        initialPageParam: undefined,
        queryFn: ({ pageParam }) =>
          request<TPath, 'GET'>(dataApi, 'GET', resolvedPath, {
            query: {
              ...query,
              cursor: pageParam,
              limit,
            },
          }),
        queryKey: buildQueryKey(resolvedPath, { ...query, limit }),
        staleTime: options?.staleTime,
      });
    },
    [dataApi, queryClient],
  );
}

// Templates are checked at the hook boundary. Once substituted, the path is a
// string and TypeScript can no longer correlate it with the original schema.
function request<Path extends ApiPath, Method extends HttpMethod>(
  client: ApiClient,
  method: Method,
  path: string,
  args?: { body?: unknown; query?: unknown },
): Promise<ResponseForPath<Path, Method>> {
  const name = method.toLowerCase() as Lowercase<HttpMethod>;
  const options =
    method === 'GET' || method === 'DELETE'
      ? { query: args?.query }
      : { body: args?.body, query: args?.query };
  return (
    client[name] as (path: string, input: typeof options) => Promise<ResponseForPath<Path, Method>>
  )(path, options);
}

function invalidatePaths(queryClient: QueryClient, paths: readonly string[]) {
  return Promise.all(
    paths.map((pattern) =>
      queryClient.invalidateQueries({
        predicate: ({ queryKey }) => matchesPath(queryKey[0], pattern),
      }),
    ),
  );
}

function matchesPath(candidate: unknown, pattern: string) {
  if (typeof candidate !== 'string') {
    return false;
  }
  if (pattern.endsWith('/*')) {
    return candidate.startsWith(pattern.slice(0, -1));
  }
  return candidate === pattern;
}

function buildQueryKey(path: string, query?: unknown): DataApiQueryKey {
  if (query && typeof query === 'object' && Object.keys(query).length > 0) {
    return [path, query];
  }
  return [path];
}

export const __testing = { buildQueryKey, matchesPath, resolveTemplate };
