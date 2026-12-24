import type { ApiPath, ResolvedPath, ResponseForPath, SchemaKeyForPath } from './paths';
import type { ApiSchemas } from './schemas/apiSchemas';

export type HttpMethod = 'DELETE' | 'GET' | 'PATCH' | 'POST' | 'PUT';

/**
 * Cursor-based pagination parameters.
 */
export interface CursorPaginationParams {
  /** Cursor for pagination boundary. */
  cursor?: string;
  /** Items per page. */
  limit?: number;
}

/**
 * Offset-based pagination response.
 */
export interface OffsetPaginationResponse<T> {
  /** Items for current page */
  items: T[];
  /** Current page number (1-based) */
  page: number;
  /** Total number of items */
  total: number;
}

/**
 * Cursor-based pagination response.
 *
 * Matches Cherry desktop's shared Data API pagination shape.
 */
export interface CursorPaginationResponse<T> {
  /** Items for current page */
  items: T[];
  /** Next cursor (undefined means no more data) */
  nextCursor?: string;
}

export type InferPaginationMode<R> =
  R extends OffsetPaginationResponse<unknown>
    ? 'offset'
    : R extends CursorPaginationResponse<unknown>
      ? 'cursor'
      : never;

export interface ApiClient {
  /**
   * Endpoint paths whose cached reads a committed backend write invalidated.
   * Publishing is opt-in per writer; only paths that were published refresh.
   */
  subscribeChanges?(listener: (paths: readonly string[]) => void): () => void;

  delete: ApiCall<'DELETE'>;
  get: ApiCall<'GET'>;
  patch: ApiCall<'PATCH'>;
  post: ApiCall<'POST'>;
  put: ApiCall<'PUT'>;
}

export type ApiPaths = keyof ApiSchemas & string;
export type ApiMethods<Path extends ApiPaths> = keyof ApiSchemas[Path] & HttpMethod;

type MethodShape<Path extends ApiPaths, Method extends ApiMethods<Path>> = ApiSchemas[Path][Method];
type Field<Shape, Key extends PropertyKey> = Key extends keyof Shape ? Shape[Key] : never;
type InputField<Shape, Key extends PropertyKey, Value = Field<Shape, Key>> = [Shape] extends [
  Record<Key, unknown>,
]
  ? { [K in Key]: Value }
  : { [K in Key]?: Value };

export type PathsForMethod<Method extends HttpMethod> = {
  [Path in ApiPaths]: Method extends ApiMethods<Path> ? ResolvedPath<Path> : never;
}[ApiPaths];

export type MethodsForPath<Path extends ApiPath> = ApiMethods<SchemaKeyForPath<Path>>;

type RequestShape<Path extends ApiPath, Method extends HttpMethod> =
  ApiSchemas[SchemaKeyForPath<Path>] extends Record<Method, infer Shape> ? Shape : never;

export type QueryOption<
  Path extends ApiPath,
  Query = Field<RequestShape<Path, 'GET'>, 'query'>,
> = InputField<RequestShape<Path, 'GET'>, 'query', Query>;

export type RequestOptions<Path extends ApiPath, Method extends HttpMethod> = InputField<
  RequestShape<Path, Method>,
  'body'
> &
  InputField<RequestShape<Path, Method>, 'query'>;

export type OptionsArgs<Options> =
  Record<never, never> extends Options ? [options?: Options] : [options: Options];

type ApiCall<Method extends HttpMethod> = <Path extends PathsForMethod<Method>>(
  path: Path,
  ...args: OptionsArgs<
    RequestOptions<Path, Method> &
      (Method extends 'GET' ? { signal?: AbortSignal } : unknown) &
      ([Path] extends [`${string}/:${string}`] ? { params: never } : unknown)
  >
) => Promise<ResponseForPath<Path, Method>>;

export type ApiHandler<Path extends ApiPaths, Method extends ApiMethods<Path>> = (
  input: { signal?: AbortSignal } & InputField<MethodShape<Path, Method>, 'params'> &
    InputField<MethodShape<Path, Method>, 'query'> &
    InputField<MethodShape<Path, Method>, 'body'>,
) => Promise<
  Field<MethodShape<Path, Method>, 'response'> extends undefined
    ? void
    : Field<MethodShape<Path, Method>, 'response'>
>;

export type ApiImplementation = {
  [Path in ApiPaths]: {
    [Method in ApiMethods<Path>]: ApiHandler<Path, Method>;
  };
};

export type HandlersFor<Schemas> = Pick<
  ApiImplementation,
  Extract<keyof Schemas, keyof ApiImplementation>
>;
