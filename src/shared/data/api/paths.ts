import type { ApiSchemas } from './schemas/apiSchemas';

export type ResolvedPath<T extends string> = T extends `${infer Prefix}/:${string}/${infer Suffix}`
  ? `${Prefix}/${string}/${ResolvedPath<Suffix>}`
  : T extends `${infer Prefix}/:${string}`
    ? `${Prefix}/${string}`
    : T;

export type ConcreteApiPaths = {
  [K in keyof ApiSchemas]: ResolvedPath<K & string>;
}[keyof ApiSchemas];

export type TemplateApiPaths = keyof ApiSchemas & string;
export type ApiPath = ConcreteApiPaths | TemplateApiPaths;

// A regular parameter consumes one segment, unlike a splat used for model IDs.
// Template-literal `${string}` alone would also match a nested endpoint.
type HasMatchingSegmentCount<
  Path extends string,
  Template extends string,
> = Template extends `${string}:${string}*${string}`
  ? true
  : Path extends `${string}/${infer PathTail}`
    ? Template extends `${string}/${infer TemplateTail}`
      ? HasMatchingSegmentCount<PathTail, TemplateTail>
      : false
    : Template extends `${string}/${string}`
      ? false
      : true;

type NonTrailingBareSplatApiPaths = {
  [K in keyof ApiSchemas]: K extends `${string}*` ? never : K;
}[keyof ApiSchemas] &
  string;

type TrailingBareSplatApiPaths = {
  [K in keyof ApiSchemas]: K extends `${string}*` ? K : never;
}[keyof ApiSchemas] &
  string;

type MatchInKeys<Path extends string, Keys extends keyof ApiSchemas> = {
  [K in Keys]: Path extends ResolvedPath<K & string>
    ? HasMatchingSegmentCount<Path, K & string> extends true
      ? K
      : never
    : never;
}[Keys];

export type MatchApiPath<Path extends string> = [
  MatchInKeys<Path, NonTrailingBareSplatApiPaths>,
] extends [never]
  ? MatchInKeys<Path, TrailingBareSplatApiPaths>
  : MatchInKeys<Path, NonTrailingBareSplatApiPaths>;

export type SchemaKeyForPath<Path extends string> = Path extends TemplateApiPaths
  ? Path
  : MatchApiPath<Path>;

export type ParamsForPath<Path extends string, Method extends string> =
  SchemaKeyForPath<Path> extends keyof ApiSchemas
    ? ApiSchemas[SchemaKeyForPath<Path>] extends { [M in Method]: { params: infer P } }
      ? P
      : never
    : never;

export type QueryParamsForPath<
  Path extends string,
  Method extends 'DELETE' | 'GET' | 'PATCH' | 'POST' | 'PUT',
> =
  SchemaKeyForPath<Path> extends keyof ApiSchemas
    ? ApiSchemas[SchemaKeyForPath<Path>] extends { [M in Method]: { query?: infer Q } }
      ? Q
      : never
    : never;

export type BodyForPath<Path extends string, Method extends string> =
  SchemaKeyForPath<Path> extends keyof ApiSchemas
    ? ApiSchemas[SchemaKeyForPath<Path>] extends { [M in Method]: { body: infer B } }
      ? B
      : never
    : never;

export type ResponseForPath<Path extends string, Method extends string> =
  SchemaKeyForPath<Path> extends keyof ApiSchemas
    ? ApiSchemas[SchemaKeyForPath<Path>] extends { [M in Method]: { response: infer R } }
      ? R
      : never
    : never;

export function resolveTemplate<Path extends string>(
  path: Path,
  params?: Record<string, string | number>,
): ResolvedPath<Path>;
export function resolveTemplate(path: string, params?: Record<string, string | number>): string {
  if (!path.includes(':')) {
    return path;
  }

  return path.replace(/(?<=\/):([a-zA-Z][a-zA-Z0-9]*)\*?/g, (_match, key: string) => {
    const value = params?.[key];
    if (value === undefined) {
      throw new Error(`Missing param "${key}" for path "${path}"`);
    }
    return String(value);
  });
}

export const agentToolBindingsPath = (agentId: string) =>
  resolveTemplate('/agents/:agentId/tool-bindings', {
    agentId,
  } satisfies ApiSchemas['/agents/:agentId/tool-bindings']['GET']['params']);
