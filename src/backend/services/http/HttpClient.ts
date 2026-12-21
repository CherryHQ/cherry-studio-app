import type { HttpError, HttpErrorDetails } from './HttpError';

export type HttpBodylessMethod = 'GET' | 'HEAD';

export type HttpBodyMethod = 'DELETE' | 'MKCOL' | 'OPTIONS' | 'PATCH' | 'POST' | 'PROPFIND' | 'PUT';

export type HttpMethod = HttpBodylessMethod | HttpBodyMethod;

export type HttpResponseType = 'json' | 'text' | 'arraybuffer';

export type HttpHeaders = Readonly<Record<string, string>>;

type HttpQueryPrimitive = boolean | number | string;

export type HttpQueryValue = HttpQueryPrimitive | null | undefined | readonly HttpQueryPrimitive[];

/** Arrays serialize as repeated keys (`tag=a&tag=b`); `null` and `undefined` values are omitted. */
export type HttpQuery = Readonly<Record<string, HttpQueryValue>>;

export interface HttpErrorResponse {
  readonly data: unknown;
  readonly headers: HttpHeaders;
  readonly status: number;
}

export interface DecodedHttpError {
  readonly code?: string;
  readonly details?: HttpErrorDetails;
  readonly message: string;
  readonly requestId?: string;
  readonly retryAfter?: string;
}

export type HttpErrorDecoder = (response: HttpErrorResponse) => DecodedHttpError | undefined;

/** Static code-owned diagnostic identifiers only; never URLs, credentials or user input. */
export interface HttpCallerMetadata {
  readonly serviceName?: string;
  readonly operation?: string;
}

interface HttpRequestBase extends HttpCallerMetadata {
  /** Public page downloads must not inherit the native cookie jar. */
  readonly credentials?: 'omit';
  /** Reject redirects, or let a domain inspect and validate each hop itself. */
  readonly redirect?: 'error' | 'manual';
  readonly errorDecoder?: HttpErrorDecoder;
  readonly headers?: HttpHeaders;
  /** Positive response-size limit in bytes. Omit when the domain has no explicit cap. */
  readonly maxResponseBytes?: number;
  /** Return a bounded text prefix instead of rejecting an oversized response. Requires text and a cap. */
  readonly truncateResponse?: boolean;
  /** Relative API path beginning with `/`. Absolute URLs are rejected. */
  readonly path: string;
  /** Redacted route for logs when the real path contains a capability or other secret. */
  readonly logPath?: string;
  readonly query?: HttpQuery;
  /** Omit for the default JSON-compatible Axios response handling. */
  readonly responseType?: HttpResponseType;
  readonly signal?: AbortSignal;
  /** Positive request timeout in milliseconds. Omit to use the client default. */
  readonly timeoutMs?: number;
}

/** GET and HEAD are bodyless; DELETE may carry a body when required by the upstream API. */
export type HttpRequest<TBody = unknown> =
  | (HttpRequestBase & { readonly body?: never; readonly method: HttpBodylessMethod })
  | (HttpRequestBase & { readonly body?: TBody; readonly method: HttpBodyMethod });

export interface HttpResponse<TData = unknown> {
  readonly data: TData;
  /** Lowercase response header names mapped to string values. */
  readonly headers: HttpHeaders;
  readonly status: number;
  /** Present only when the request opts into bounded text truncation. */
  readonly truncated?: boolean;
}

type MaybePromise<T> = Promise<T> | T;

/**
 * App-owned interceptor contract. Interceptors are scoped to the client that
 * installs them and never receive Axios request, response, or error objects.
 */
export interface HttpInterceptor {
  onError?(error: HttpError, request: HttpRequest<unknown>): MaybePromise<HttpError>;
  onRequest?(request: HttpRequest<unknown>): MaybePromise<HttpRequest<unknown>>;
  onResponse?(
    response: HttpResponse<unknown>,
    request: HttpRequest<unknown>,
  ): MaybePromise<HttpResponse<unknown>>;
}

export interface HttpClient {
  request<TResponse, TBody = unknown>(
    request: HttpRequest<TBody>,
  ): Promise<HttpResponse<TResponse>>;
}
