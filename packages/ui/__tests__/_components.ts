/**
 * A composite imports its children directly. Let those children use the same doubles as
 * the public entry point. A getter defers lookup until the suite's own factory has returned.
 */
export function forward(...names: string[]) {
  const children: Record<string, unknown> = {};
  for (const name of names) {
    Object.defineProperty(children, name, {
      enumerable: true,
      configurable: true,
      get: () => jest.requireMock<Record<string, unknown>>('@cherrystudio/ui/components')[name],
    });
  }
  return children;
}
