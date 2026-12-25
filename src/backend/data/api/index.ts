import { loggerService } from '@/shared/core/logger/LoggerService';
import { DataApiError, ErrorCode } from '@/shared/data/api/errors';
import type { ApiClient, ApiImplementation, HttpMethod } from '@/shared/data/api/types';

import { subscribeDataApiChanges } from '../dataApiChanges';
import type { DataApiLazyRouteSource, LazyRouteGroup } from './types';
export type { DataApiLazyRouteSource, LazyRouteGroup } from './types';

const logger = loggerService.withContext('DataApi');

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

export class DataApiService implements ApiClient {
  private readonly routesByPrefix = new Map<string, CompiledRoute[]>();
  private readonly pendingGroups = new Map<string, { group: LazyRouteGroup; order: number }[]>();
  private readonly loadedGroups = new Set<LazyRouteGroup>();

  /** Committed backend writes publish the endpoint paths they invalidated; see `dataApiChanges`. */
  readonly subscribeChanges = subscribeDataApiChanges;

  constructor({ lazyGroups }: DataApiLazyRouteSource) {
    lazyGroups.forEach((group, order) => {
      for (const prefix of group.prefixes) {
        const groups = this.pendingGroups.get(prefix);
        if (groups) groups.push({ group, order });
        else this.pendingGroups.set(prefix, [{ group, order }]);
      }
    });
  }

  private indexRoutes(handlers: Partial<ApiImplementation>, groupOrder: number): void {
    const changed = new Set<CompiledRoute[]>();
    Object.entries(handlers).forEach(([template, methods], routeOrder) => {
      const segments = splitPath(template);
      const prefix = segments[0];
      if (!prefix || prefix.startsWith(':')) {
        throw new Error(`Data API route requires a static first segment: ${template}`);
      }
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

  readonly delete = this.endpoint('DELETE');
  readonly get = this.endpoint('GET');
  readonly patch = this.endpoint('PATCH');
  readonly post = this.endpoint('POST');
  readonly put = this.endpoint('PUT');

  private endpoint<Method extends HttpMethod>(method: Method): ApiClient[Lowercase<Method>] {
    // Only the router erases endpoint-specific types to dispatch the selected handler.
    return ((path: string, options?: { body?: unknown; query?: unknown; signal?: AbortSignal }) =>
      this.request(
        method,
        path,
        method === 'GET' || method === 'DELETE'
          ? {
              query: options?.query,
              ...(method === 'GET' && options?.signal ? { signal: options.signal } : {}),
            }
          : (options ?? {}),
      )) as ApiClient[Lowercase<Method>];
  }

  private async request(
    method: HttpMethod,
    path: string,
    payload: { body?: unknown; query?: unknown; signal?: AbortSignal },
  ): Promise<unknown> {
    payload.signal?.throwIfAborted();
    const pathSegments = splitPath(path);
    const prefix = pathSegments[0];
    if (prefix && this.pendingGroups.has(prefix)) {
      // Yield once so lazy route require() never blocks a caller's synchronous render commit.
      await Promise.resolve();
      payload.signal?.throwIfAborted();
      this.loadGroups(prefix);
    }
    const candidates = prefix ? (this.routesByPrefix.get(prefix) ?? []) : [];
    let matchedTemplate: string | undefined;

    for (const route of candidates) {
      const params = matchSegments(route.segments, pathSegments);
      if (!params) {
        continue;
      }

      matchedTemplate = route.template;
      const handler = route.handlers[method];
      if (handler) {
        try {
          const result = await handler({ ...payload, params });
          payload.signal?.throwIfAborted();
          return result;
        } catch (error) {
          if (
            !payload.signal?.aborted &&
            (!(error instanceof DataApiError) || error.code === ErrorCode.INTERNAL_SERVER_ERROR)
          ) {
            logger.error('Data API internal error', error as Error, {
              operation: 'data_api.internal',
              phase: method,
              capabilityId: route.template.replace(/^\/+/, ''),
              code: error instanceof DataApiError ? error.code : undefined,
            });
          }
          throw error;
        }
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
