import type * as fc from 'fast-check';

function parseSeed(raw: string | undefined, fallback: number): number | undefined {
  const value = raw?.trim();
  if (!value) return fallback;
  if (value.toLowerCase() === 'random') return undefined;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed)) {
    throw new Error(`Invalid FC_SEED "${raw}": expected an integer or "random"`);
  }
  return parsed;
}

function parseNumRuns(raw: string | undefined, fallback: number): number {
  const value = raw?.trim();
  if (!value) return fallback;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    throw new Error(`Invalid FC_NUM_RUNS "${raw}": expected a positive integer`);
  }
  return parsed;
}

/**
 * Deterministic `fast-check` defaults for CI with opt-in `FC_SEED` (integer or
 * `"random"`) and `FC_NUM_RUNS` (positive integer) overrides for local runs.
 */
export function fastCheckParams(
  defaultSeed: number,
  defaultNumRuns: number,
): Pick<fc.Parameters<unknown>, 'seed' | 'numRuns'> {
  const seed = parseSeed(process.env.FC_SEED, defaultSeed);
  const numRuns = parseNumRuns(process.env.FC_NUM_RUNS, defaultNumRuns);
  return seed === undefined ? { numRuns } : { seed, numRuns };
}
