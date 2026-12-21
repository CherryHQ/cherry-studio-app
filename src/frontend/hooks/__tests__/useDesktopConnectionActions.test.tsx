import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { useDesktopConnectionActions } from '../useDesktopConnections';

const mockRemove = jest.fn();
const mockPreview = jest.fn();
const mockImport = jest.fn();
let mockModule = {
  remove: mockRemove,
  preview: mockPreview,
  import: mockImport,
};
const mockInvalidateQueries = jest.fn(async () => undefined);

jest.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({ invalidateQueries: mockInvalidateQueries }),
}));
jest.mock('@/frontend/data', () => ({
  useBackendModule: () => mockModule,
  useQuery: jest.fn(),
}));

function createDeferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('useDesktopConnectionActions', () => {
  let actions!: ReturnType<typeof useDesktopConnectionActions>;
  let renderer: ReactTestRenderer;

  function Probe() {
    actions = useDesktopConnectionActions();
    return null;
  }

  beforeEach(() => {
    jest.clearAllMocks();
    mockModule = {
      remove: mockRemove,
      preview: mockPreview,
      import: mockImport,
    };
    act(() => {
      renderer = create(<Probe />);
    });
  });

  afterEach(() => {
    act(() => renderer.unmount());
  });

  it('enforces single-flight exclusivity across action kinds and exposes active flags', async () => {
    const previewDeferred = createDeferred<{ id: string }>();
    mockPreview.mockImplementationOnce(() => previewDeferred.promise);

    let pendingPreview!: Promise<unknown>;
    act(() => {
      pendingPreview = actions.preview('conn-1');
    });
    expect(actions.isPreviewing).toBe(true);
    expect(actions.isRemoving).toBe(false);
    expect(actions.isImporting).toBe(false);

    expect(await actions.remove('conn-1')).toBeUndefined();
    expect(mockRemove).not.toHaveBeenCalled();

    await act(async () => {
      previewDeferred.resolve({ id: 'conn-1' });
      expect(await pendingPreview).toEqual({ id: 'conn-1' });
    });

    expect(actions.isPreviewing).toBe(false);
    expect(mockInvalidateQueries).toHaveBeenCalledTimes(1);
    const predicate = (
      mockInvalidateQueries.mock.calls[0] as unknown as [
        { predicate: (q: { queryKey: unknown[] }) => boolean },
      ]
    )[0].predicate;
    expect(predicate({ queryKey: ['/desktop-connections'] })).toBe(true);
    expect(predicate({ queryKey: ['/providers'] })).toBe(false);
    expect(predicate({ queryKey: ['providers', 'catalog'] })).toBe(false);
  });

  it('invalidates affected queries and returns undefined on unmount abort, while rethrowing live failures', async () => {
    const importDeferred = createDeferred<{ imported: number }>();
    let importSignal!: AbortSignal;
    mockImport.mockImplementationOnce((_id, _input, signal: AbortSignal) => {
      importSignal = signal;
      return importDeferred.promise;
    });

    const failure = new Error('network error');
    mockRemove.mockRejectedValueOnce(failure);
    await act(async () => {
      await expect(actions.remove('conn-1')).rejects.toThrow('network error');
    });
    expect(actions.isRemoving).toBe(false);
    expect(mockInvalidateQueries).toHaveBeenCalledTimes(1);

    mockInvalidateQueries.mockClear();
    let pendingImport!: Promise<unknown>;
    act(() => {
      pendingImport = actions.importSelected('conn-1', {
        selections: [{ mode: 'provider', providerId: 'p1' }],
      });
    });
    expect(actions.isImporting).toBe(true);

    act(() => renderer.unmount());
    expect(importSignal.aborted).toBe(true);

    importDeferred.resolve({ imported: 1 });
    expect(await pendingImport).toBeUndefined();
    expect(mockInvalidateQueries).toHaveBeenCalledTimes(1);
    const predicate = (
      mockInvalidateQueries.mock.calls[0] as unknown as [
        { predicate: (q: { queryKey: unknown[] }) => boolean },
      ]
    )[0].predicate;
    expect(predicate({ queryKey: ['/providers/p1'] })).toBe(true);
    expect(predicate({ queryKey: ['/models'] })).toBe(true);
    expect(predicate({ queryKey: ['providers', 'catalog'] })).toBe(true);
    expect(predicate({ queryKey: ['providers', 'account', 'p1'] })).toBe(false);
  });
});
