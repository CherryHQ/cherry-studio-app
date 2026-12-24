import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { useClipboard } from '../useClipboard';

const mockWrite = jest.fn();
const mockToast = jest.fn();
jest.mock('expo-clipboard', () => ({ setStringAsync: (value: string) => mockWrite(value) }));
jest.mock('@cherrystudio/ui/components', () => ({
  useToast: () => ({ toast: { show: mockToast } }),
}));
describe('useClipboard', () => {
  let copy: ReturnType<typeof useClipboard>;
  let view: ReactTestRenderer;
  function Probe() {
    copy = useClipboard();
    return null;
  }
  beforeEach(() => {
    jest.clearAllMocks();
    act(() => {
      view = create(<Probe />);
    });
  });
  afterEach(() => act(() => view.unmount()));
  test('a false native result fails and emits only the translated failure', async () => {
    mockWrite.mockResolvedValueOnce(false);
    expect((await copy('value', { success: 'ok', failure: 'failed' })).status).toBe('failed');
    expect(mockToast).toHaveBeenCalledTimes(1);
    expect(mockToast).toHaveBeenCalledWith({ label: 'failed', variant: 'danger' });
  });
  test('silent success and cancelled reads show no feedback', async () => {
    mockWrite.mockResolvedValueOnce(true);
    expect((await copy('value')).status).toBe('completed');
    expect(
      (
        await copy(
          async () => {
            throw Object.assign(new Error(), { name: 'AbortError' });
          },
          { failure: 'failed' },
        )
      ).status,
    ).toBe('cancelled');
    expect(mockWrite).toHaveBeenCalledTimes(1);
    expect(mockToast).not.toHaveBeenCalled();
  });
});
