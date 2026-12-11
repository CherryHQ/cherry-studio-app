/** Keep a stable port for callers that capture a service before its first operation. */
export function createLazyServicePort<T extends object>(
  resolve: () => T,
  overrides?: Partial<T>,
): T {
  const methods = new Map<PropertyKey, unknown>();
  return new Proxy({} as T, {
    get(_target, key) {
      if (overrides && Object.hasOwn(overrides, key)) return Reflect.get(overrides, key);
      if (methods.has(key)) return methods.get(key);
      const service = resolve();
      const member: unknown = Reflect.get(service, key);
      if (typeof member !== 'function') return member;
      const method = member.bind(service);
      methods.set(key, method);
      return method;
    },
  });
}
