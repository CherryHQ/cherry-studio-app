import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { SshError } from '@/shared/data/types/ssh';

import { useSshAction } from '../useSsh';

const mockToastShow = jest.fn();
let focusEffectCallback: (() => (() => void) | void) | undefined;
let focusCleanup: (() => void) | void;

jest.mock('@cherrystudio/ui/components', () => ({
  useToast: () => ({ toast: { show: mockToastShow } }),
}));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
jest.mock('expo-router', () => ({
  useFocusEffect: (effect: () => (() => void) | void) => {
    focusEffectCallback = effect;
  },
}));
jest.mock('@/frontend/data', () => ({
  useBackendModule: jest.fn(),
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

describe('useSshAction', () => {
  let actionHook!: ReturnType<typeof useSshAction>;
  let renderer: ReactTestRenderer;

  function Probe() {
    actionHook = useSshAction();
    return null;
  }

  function focus() {
    act(() => {
      focusCleanup = focusEffectCallback?.();
    });
  }

  function blur() {
    act(() => {
      if (typeof focusCleanup === 'function') {
        focusCleanup();
        focusCleanup = undefined;
      }
    });
  }

  beforeEach(() => {
    jest.clearAllMocks();
    focusEffectCallback = undefined;
    focusCleanup = undefined;
    act(() => {
      renderer = create(<Probe />);
    });
  });

  afterEach(() => {
    act(() => renderer.unmount());
  });

  it('ignores calls while unfocused and activates on focus', async () => {
    const spy = jest.fn(async () => 'ok');
    expect(await actionHook.run(spy)).toBeUndefined();
    expect(spy).not.toHaveBeenCalled();

    focus();
    let result: string | undefined;
    await act(async () => {
      result = await actionHook.run(spy);
    });
    expect(result).toBe('ok');
    expect(spy).toHaveBeenCalledTimes(1);
    expect(actionHook.busy).toBe(false);
  });

  it('shows localized error toast when active action fails', async () => {
    focus();
    await act(async () => {
      await actionHook.run(async () => {
        throw new SshError('authentication');
      });
    });

    expect(mockToastShow).toHaveBeenCalledWith({
      label: 'ssh.error.authentication',
      variant: 'danger',
    });
    expect(actionHook.busy).toBe(false);
  });

  it('keeps a cancelled action busy and returns its resolved result while focused', async () => {
    focus();
    const pending = createDeferred<string>();
    let actionSignal!: AbortSignal;
    let run!: Promise<string | undefined>;

    act(() => {
      run = actionHook.run((signal) => {
        actionSignal = signal;
        return pending.promise;
      });
    });
    act(() => actionHook.cancel());
    expect(actionSignal.aborted).toBe(true);
    expect(actionHook.busy).toBe(true);

    const duplicate = jest.fn(async () => 'duplicate');
    expect(await actionHook.run(duplicate)).toBeUndefined();
    expect(duplicate).not.toHaveBeenCalled();

    await act(async () => {
      pending.resolve('unknown-result');
      await expect(run).resolves.toBe('unknown-result');
    });
    expect(actionHook.busy).toBe(false);
    expect(mockToastShow).not.toHaveBeenCalled();
  });

  it('suppresses a cancelled action rejection while focused', async () => {
    focus();
    const pending = createDeferred<string>();
    let run!: Promise<string | undefined>;

    act(() => {
      run = actionHook.run(() => pending.promise);
    });
    act(() => actionHook.cancel());
    expect(actionHook.busy).toBe(true);

    await act(async () => {
      pending.reject(new Error('cancelled failure'));
      await expect(run).resolves.toBeUndefined();
    });
    expect(actionHook.busy).toBe(false);
    expect(mockToastShow).not.toHaveBeenCalled();
  });

  it.each(['resolve', 'reject'] as const)(
    'blocks new actions after refocus until the blurred action settles (%s)',
    async (settlement) => {
      focus();
      const stale = createDeferred<string>();
      let staleSignal!: AbortSignal;
      let staleRun!: Promise<string | undefined>;

      act(() => {
        staleRun = actionHook.run((signal) => {
          staleSignal = signal;
          return stale.promise;
        });
      });
      expect(actionHook.busy).toBe(true);

      blur();
      expect(staleSignal.aborted).toBe(true);
      expect(actionHook.busy).toBe(true);

      focus();
      expect(actionHook.busy).toBe(true);
      const blockedOp = jest.fn(async () => 'blocked');
      expect(await actionHook.run(blockedOp)).toBeUndefined();
      expect(blockedOp).not.toHaveBeenCalled();

      await act(async () => {
        if (settlement === 'resolve') {
          stale.resolve('stale-result');
        } else {
          stale.reject(new Error('stale failure'));
        }
        await expect(staleRun).resolves.toBeUndefined();
      });
      expect(mockToastShow).not.toHaveBeenCalled();
      expect(actionHook.busy).toBe(false);

      await act(async () => {
        await expect(actionHook.run(async () => 'fresh-result')).resolves.toBe('fresh-result');
      });
      expect(actionHook.busy).toBe(false);
    },
  );
});
