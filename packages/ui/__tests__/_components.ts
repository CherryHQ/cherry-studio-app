/**
 * A composite imports its children directly. Let those children use the same doubles as
 * the public entry point. A getter defers lookup until the suite's own factory has returned.
 */
const MOCK_ENTRIES = ['@cherrystudio/ui/components', '@cherrystudio/ui/materials'] as const;

export function forward(...names: string[]) {
  const children: Record<string, unknown> = {};
  for (const name of names) {
    Object.defineProperty(children, name, {
      enumerable: true,
      configurable: true,
      get: () => {
        for (const entry of MOCK_ENTRIES) {
          const mod = jest.requireMock<Record<string, unknown>>(entry);
          if (mod && name in mod) return mod[name];
        }
        return undefined;
      },
    });
  }
  return children;
}
