import { evaluateRoot, createLibrary, createParser, defineComponent } from '@openuidev/lang-core';

import {
  cardDefinitions,
  cardExtensions,
  cardRoot,
  type GenerativeComponent,
} from '@/shared/data/types/generativeUI';

import { MAX_PROGRAM_SOURCE_LENGTH, readProgram } from './program';

// A headless catalog lets copy and export validate the same programs without
// importing React Native views or instantiating a query or mutation provider.
export function cardLibraryDefinition<R>(render: (name: GenerativeComponent) => R) {
  return {
    root: cardRoot,
    components: [...cardDefinitions.values()].map(({ name, props, description }) =>
      defineComponent<typeof props, R>({ name, props, description, component: render(name) }),
    ),
    ...cardExtensions,
  };
}
export const catalog = createLibrary(cardLibraryDefinition(() => null));
export const schema = catalog.toJSONSchema();
const parser = createParser(schema, catalog.root);

type ValidatedStatic = {
  program: NonNullable<ReturnType<typeof readProgram>>;
  result: ReturnType<typeof parser.parse>;
};

const functions = Object.fromEntries(
  Object.entries(schema.functions ?? {}).map(([name, spec]) => [
    name,
    { ...spec, fn: catalog.functions[name].fn },
  ]),
);

export function evaluateCard(
  result: ValidatedStatic['result'],
  getState: (id: string) => unknown,
  resolveRef: (id: string) => unknown,
) {
  return evaluateRoot(result, {
    ctx: { getState, resolveRef, functions, actions: schema.actions },
    store: null,
    library: catalog,
  });
}

const MAX_VALIDATED_CACHE = 64;
const validatedCache = new Map<string, ValidatedStatic | null>();

export function readValidatedStatic(
  source: string,
  preParsed?: ReturnType<typeof readProgram>,
): ValidatedStatic | null {
  if (source.length > MAX_PROGRAM_SOURCE_LENGTH) return null;
  if (validatedCache.has(source)) {
    const cached = validatedCache.get(source) ?? null;
    validatedCache.delete(source);
    validatedCache.set(source, cached);
    return cached;
  }
  let validated: ValidatedStatic | null = null;
  const program = preParsed === undefined ? readProgram(source, false) : preParsed;
  if (program) {
    try {
      const result = parser.parse(program.response);
      const { root, meta, queryStatements, mutationStatements } = result;
      if (
        root &&
        !meta.incomplete &&
        !meta.unresolved.length &&
        !meta.errors.length &&
        !queryStatements.some(({ toolAST }) => toolAST?.k !== 'Str' || toolAST.v !== 'usage') &&
        !mutationStatements.some(({ toolAST }) => toolAST?.k !== 'Str' || toolAST.v !== 'copyText')
      ) {
        validated = { program, result };
      }
    } catch {
      validated = null;
    }
  }
  if (validatedCache.size >= MAX_VALIDATED_CACHE) {
    const oldest = validatedCache.keys().next().value;
    if (oldest !== undefined) validatedCache.delete(oldest);
  }
  validatedCache.set(source, validated);
  return validated;
}
