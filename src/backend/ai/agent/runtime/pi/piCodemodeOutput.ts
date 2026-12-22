import type { Context } from '@earendil-works/chord/context';
import type { CodemodeStoreWrites } from '@earendil-works/pi-codemode';
import type { ToolExecutionApi, ToolExecutionResult } from '@earendil-works/pi-durable';
import { CodemodeStoreDoc, type CodemodeToolOptions } from '@earendil-works/pi-durable/codemode';

// Pi's native entry does not export its store limits. Match its 256 Ki-character
// JSON value limit and reserve 256 Ki characters in the 1 Mi-character store for scripts/receipts.
const MAX_OUTPUT_JSON_CHARACTERS = 256 * 1024;
export const PI_CODEMODE_STORE_CHARACTERS = 4 * MAX_OUTPUT_JSON_CHARACTERS;
const MAX_OUTPUT_STORE_CHARACTERS = PI_CODEMODE_STORE_CHARACTERS - MAX_OUTPUT_JSON_CHARACTERS;
const DEFAULT_CODEMODE_MAX_OUTPUT_TOKENS = 10_000;
const MIN_CODEMODE_MAX_OUTPUT_TOKENS = 1_000;
const SMALL_CONTEXT_WINDOW_THRESHOLD = DEFAULT_CODEMODE_MAX_OUTPUT_TOKENS * 8;

/** Cap default script output for smaller context windows; larger/unknown keep Pi's 10k default. */
export function resolvePiCodemodeMaxOutputTokens(contextWindow?: number): number {
  if (
    contextWindow === undefined ||
    !Number.isFinite(contextWindow) ||
    contextWindow <= 0 ||
    contextWindow >= SMALL_CONTEXT_WINDOW_THRESHOLD
  ) {
    return DEFAULT_CODEMODE_MAX_OUTPUT_TOKENS;
  }
  return Math.max(MIN_CODEMODE_MAX_OUTPUT_TOKENS, Math.floor(contextWindow / 8));
}

/** Console overflow is private working data, not a file-library artifact. */
export async function retainPiCodemodeOutput(
  name: string,
  text: string,
  api: ToolExecutionApi,
  context: Context,
  storeWrites?: CodemodeStoreWrites,
): ReturnType<NonNullable<CodemodeToolOptions['writeOutput']>> {
  // Avoid serializing text already known to exceed the limit.
  const outputCharacters =
    text.length > MAX_OUTPUT_JSON_CHARACTERS ? text.length : JSON.stringify(text).length;
  if (outputCharacters > MAX_OUTPUT_JSON_CHARACTERS)
    return {
      kind: 'failed',
      error: 'Text output exceeds the working cache limit. Print a smaller result.',
    };
  const key = `codemode-output:${api.taskId}:${name}`;
  return api.commit(async (tx) => {
    const store = await tx.doc(CodemodeStoreDoc, api.conversationId);
    if (store.values[key] === undefined) {
      // The native runner commits these writes after formatting output. Check both snapshots;
      // future deletions must not make the independent overflow commit exceed its budget either.
      const values: Record<string, unknown> = Object.assign(Object.create(null), store.values);
      for (const name of storeWrites?.delete ?? []) delete values[name];
      Object.assign(values, storeWrites?.set);
      const exceedsBudget = [store.values, values].some(
        (candidate) =>
          Object.entries(candidate).reduce(
            (total, [name, value]) => total + name.length + JSON.stringify(value).length,
            key.length + outputCharacters,
          ) > MAX_OUTPUT_STORE_CHARACTERS,
      );
      if (exceedsBudget)
        return {
          kind: 'failed',
          error: 'Working cache has no room for this output. Print a smaller result.',
        };
      // CodemodeSandboxBase serializes JsonValues before load() sees them; retain the raw text.
      store.values[key] = text;
    }
    return { kind: 'saved', path: `store:${key}` };
  }, context);
}

const SCRIPT_ERROR = 'Script error:\n';
const FAILURE_KINDS = [
  ['Script timed out: ', 'script_timeout'],
  ['Script aborted: ', 'script_aborted'],
  ['Script sandbox failed: ', 'sandbox_failed'],
] as const;

/**
 * The diagnostic cause of a failed script. Its structured error stays inside Code Mode, so this
 * reads the failure upstream formats for the model; output cut before it keeps `script_failed`.
 */
export function piCodemodeFailureCode(result: ToolExecutionResult): string {
  const text = (result.output ?? [])
    .flatMap((item) => (item.type === 'text' ? [item.text] : []))
    .join('\n');
  const start = text.lastIndexOf(SCRIPT_ERROR);
  if (start === -1) return 'script_failed';
  const head = text.slice(start + SCRIPT_ERROR.length);
  for (const [prefix, code] of FAILURE_KINDS) if (head.startsWith(prefix)) return code;
  // A failed child may have been caught before an unrelated script exception.
  // Call statuses do not establish the cause of the terminating error.
  return 'script_error';
}
