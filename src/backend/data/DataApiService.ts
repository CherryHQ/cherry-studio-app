import { DataApiError, ErrorCode } from '@/shared/data/api/errors';
import type {
  BodyForPath,
  ConcreteApiPaths,
  QueryParamsForPath,
  ResponseForPath,
} from '@/shared/data/api/paths';
import type { ApiClient, ApiImplementation, HttpMethod } from '@/shared/data/api/types';

import { subscribeDataApiChanges } from './dataApiChanges';

type RouteHandler = (input: {
  body?: unknown;
  params: Record<string, string>;
  query?: unknown;
  signal?: AbortSignal;
}) => Promise<unknown>;

type CompiledRoute = {
  groupOrder: number;
  routeOrder: number;
  handlers: Partial<Record<HttpMethod, RouteHandler>>;
  segments: string[];
  specificity: number;
  template: string;
};

export type LazyRouteGroup = {
  /** Static first segments. Use an empty string for root or parameter-first routes. */
  readonly prefixes: readonly string[];
  readonly load: () => Partial<ApiImplementation>;
};

export type DataApiLazyRouteSource = { readonly lazyGroups: readonly LazyRouteGroup[] };
export type DataApiRouteSource = ApiImplementation | DataApiLazyRouteSource;

export class DataApiService implements ApiClient {
  private readonly routesByPrefix = new Map<string, CompiledRoute[]>();
  private readonly pendingGroups = new Map<string, { group: LazyRouteGroup; order: number }[]>();
  private readonly loadedGroups = new Set<LazyRouteGroup>();

  /** Committed backend writes publish the endpoint paths they invalidated; see `dataApiChanges`. */
  readonly subscribeChanges = subscribeDataApiChanges;

  constructor(routes: DataApiRouteSource) {
    if ('lazyGroups' in routes) {
      routes.lazyGroups.forEach((group, order) => {
        for (const prefix of group.prefixes) {
          const groups = this.pendingGroups.get(prefix);
          if (groups) groups.push({ group, order });
          else this.pendingGroups.set(prefix, [{ group, order }]);
        }
      });
    } else {
      this.indexRoutes(routes, 0);
    }
  }

  private indexRoutes(handlers: Partial<ApiImplementation>, groupOrder: number): void {
    const changed = new Set<CompiledRoute[]>();
    Object.entries(handlers).forEach(([template, methods], routeOrder) => {
      const segments = splitPath(template);
      const first = segments[0];
      const prefix = first && !first.startsWith(':') ? first : '';
      let routes = this.routesByPrefix.get(prefix);
      if (!routes) {
        routes = [];
        this.routesByPrefix.set(prefix, routes);
      }
      routes.push({
        groupOrder,
        routeOrder,
        handlers: methods as Partial<Record<HttpMethod, RouteHandler>>,
        segments,
        specificity: routeSpecificity(segments),
        template,
      });
      changed.add(routes);
    });
    for (const routes of changed) routes.sort(compareRoutes);
  }

  private loadGroups(prefix: string): void {
    const pending = this.pendingGroups.get(prefix);
    if (!pending) return;
    for (const { group, order } of pending) {
      if (this.loadedGroups.has(group)) continue;
      this.indexRoutes(group.load(), order);
      this.loadedGroups.add(group);
    }
    this.pendingGroups.delete(prefix);
  }

  delete<TPath extends ConcreteApiPaths>(
    path: TPath,
    options?: { query?: QueryParamsForPath<TPath, 'DELETE'> },
  ): Promise<ResponseForPath<TPath, 'DELETE'>> {
    return this.request('DELETE', path, { query: options?.query }) as Promise<
      ResponseForPath<TPath, 'DELETE'>
    >;
  }

  get<TPath extends ConcreteApiPaths>(
    path: TPath,
    options?: { query?: QueryParamsForPath<TPath, 'GET'>; signal?: AbortSignal },
  ): Promise<ResponseForPath<TPath, 'GET'>> {
    return this.request('GET', path, {
      query: options?.query,
      ...(options?.signal ? { signal: options.signal } : {}),
    }) as Promise<ResponseForPath<TPath, 'GET'>>;
  }

  patch<TPath extends ConcreteApiPaths>(
    path: TPath,
    options: {
      body?: BodyForPath<TPath, 'PATCH'>;
      query?: QueryParamsForPath<TPath, 'PATCH'>;
    },
  ): Promise<ResponseForPath<TPath, 'PATCH'>> {
    return this.request('PATCH', path, options) as Promise<ResponseForPath<TPath, 'PATCH'>>;
  }

  post<TPath extends ConcreteApiPaths>(
    path: TPath,
    options: {
      body?: BodyForPath<TPath, 'POST'>;
      query?: QueryParamsForPath<TPath, 'POST'>;
    },
  ): Promise<ResponseForPath<TPath, 'POST'>> {
    return this.request('POST', path, options) as Promise<ResponseForPath<TPath, 'POST'>>;
  }

  put<TPath extends ConcreteApiPaths>(
    path: TPath,
    options: {
      body: BodyForPath<TPath, 'PUT'>;
      query?: QueryParamsForPath<TPath, 'PUT'>;
    },
  ): Promise<ResponseForPath<TPath, 'PUT'>> {
    return this.request('PUT', path, options) as Promise<ResponseForPath<TPath, 'PUT'>>;
  }

  private async request(
    method: HttpMethod,
    path: string,
    payload: { body?: unknown; query?: unknown; signal?: AbortSignal },
  ): Promise<unknown> {
    payload.signal?.throwIfAborted();
    const pathSegments = splitPath(path);
    const prefix = pathSegments[0] ?? '';
    this.loadGroups(prefix);
    this.loadGroups('');
    const direct = this.routesByPrefix.get(prefix);
    const fallback = this.routesByPrefix.get('');
    const candidates =
      direct && fallback && direct !== fallback
        ? [...direct, ...fallback].sort(compareRoutes)
        : (direct ?? fallback ?? []);
    let matchedTemplate: string | undefined;

    for (const route of candidates) {
      const params = matchSegments(route.segments, pathSegments);
      if (!params) {
        continue;
      }

      matchedTemplate = route.template;
      const handler = route.handlers[method];
      if (handler) {
        const result = await handler({ ...payload, params });
        payload.signal?.throwIfAborted();
        return result;
      }
    }

    if (matchedTemplate) {
      throw new DataApiError(
        ErrorCode.METHOD_NOT_ALLOWED,
        [method, 'is not supported for', matchedTemplate].join(' '),
      );
    }

    throw new DataApiError(
      ErrorCode.NOT_FOUND,
      ['DataApi route not found:', method, path].join(' '),
    );
  }
}

function compareRoutes(left: CompiledRoute, right: CompiledRoute): number {
  return (
    right.specificity - left.specificity ||
    left.groupOrder - right.groupOrder ||
    left.routeOrder - right.routeOrder
  );
}

function routeSpecificity(segments: readonly string[]): number {
  return segments.length * 100 + segments.filter((segment) => !segment.startsWith(':')).length;
}

function splitPath(path: string): string[] {
  return path.split('/').filter(Boolean);
}

function matchSegments(
  templateSegments: readonly string[],
  pathSegments: readonly string[],
): Record<string, string> | null {
  return matchFrom(templateSegments, pathSegments, 0, 0, {});
}

function matchFrom(
  templateSegments: readonly string[],
  pathSegments: readonly string[],
  templateIndex: number,
  pathIndex: number,
  params: Record<string, string>,
): Record<string, string> | null {
  if (templateIndex === templateSegments.length) {
    return pathIndex === pathSegments.length ? params : null;
  }

  const templateSegment = templateSegments[templateIndex];
  if (!templateSegment) {
    return null;
  }

  if (templateSegment.startsWith(':') && templateSegment.endsWith('*')) {
    const key = templateSegment.slice(1, -1);
    const suffixLength = templateSegments.length - templateIndex - 1;
    const maxConsumed = pathSegments.length - pathIndex - suffixLength;
    for (let consumed = maxConsumed; consumed >= 1; consumed -= 1) {
      const captured = pathSegments.slice(pathIndex, pathIndex + consumed);
      const next = matchFrom(
        templateSegments,
        pathSegments,
        templateIndex + 1,
        pathIndex + consumed,
        { ...params, [key]: captured.map(decodePathSegment).join('/') },
      );
      if (next) {
        return next;
      }
    }
    return null;
  }

  const pathSegment = pathSegments[pathIndex];
  if (pathSegment === undefined) {
    return null;
  }
  if (templateSegment.startsWith(':')) {
    return matchFrom(templateSegments, pathSegments, templateIndex + 1, pathIndex + 1, {
      ...params,
      [templateSegment.slice(1)]: decodePathSegment(pathSegment),
    });
  }
  if (templateSegment !== pathSegment) {
    return null;
  }
  return matchFrom(templateSegments, pathSegments, templateIndex + 1, pathIndex + 1, params);
}

function decodePathSegment(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    throw new DataApiError(
      ErrorCode.BAD_REQUEST,
      ['Invalid encoded path segment:', segment].join(' '),
    );
  }
}
