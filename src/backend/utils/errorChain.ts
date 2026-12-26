const MAX_CAUSE_DEPTH = 3;

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object';
}

/** Keep the actual exceptions so non-enumerable causes and identity-based diagnostics survive. */
export function getErrorChain(error: unknown): Record<string, unknown>[] {
  const chain: Record<string, unknown>[] = [];
  let current = error;
  while (isObject(current) && !chain.includes(current)) {
    chain.push(current);
    if (chain.length > MAX_CAUSE_DEPTH) break;
    const cause = current.cause;
    current = isObject(cause)
      ? cause
      : Array.isArray(current.errors)
        ? current.errors.find(isObject)
        : undefined;
  }
  return chain;
}
