import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { useProviderHeaderSheet } from '../hooks/useProviderHeaderSheet';

describe('provider header sheet', () => {
  const setExtraHeaders = jest.fn<Promise<boolean>, [Record<string, string>]>(async () => true);
  let renderer: ReactTestRenderer;
  let sheet: ReturnType<typeof useProviderHeaderSheet>;
  let headers: Record<string, string>;

  function Probe() {
    sheet = useProviderHeaderSheet(headers, { setExtraHeaders });
    return null;
  }

  beforeEach(() => {
    jest.clearAllMocks();
    headers = {
      'CommandCode-Session-Id': 'uuid-1',
      'X-Trace': 'trace-1',
    };
    act(() => {
      renderer = create(<Probe />);
    });
  });

  afterEach(() => {
    act(() => renderer.unmount());
  });

  it('adds nothing when cancelled', () => {
    act(() => sheet.startAdd());
    act(() => sheet.change({ name: 'X-New', value: 'val' }));
    act(() => sheet.close());
    expect(setExtraHeaders).not.toHaveBeenCalled();
    expect(sheet.state?.open).toBe(false);
  });

  it('validates empty, invalid, and case-insensitive duplicate names and invalid values', () => {
    act(() => sheet.startAdd());
    expect(sheet.hasError).toBe(true);
    expect(sheet.nameError).toBe('empty-name');
    expect(sheet.valueError).toBe('empty-value');

    act(() => sheet.change({ name: 'Bad Name', value: 'ok' }));
    expect(sheet.nameError).toBe('invalid-name');
    expect(sheet.valueError).toBeUndefined();

    act(() => sheet.change({ name: 'commandcode-session-id', value: 'uuid-2' }));
    expect(sheet.nameError).toBe('duplicate-name');

    act(() => sheet.change({ name: 'X-New', value: 'line1\nline2' }));
    expect(sheet.nameError).toBeUndefined();
    expect(sheet.valueError).toBe('invalid-value');

    act(() => sheet.submit());
    expect(setExtraHeaders).not.toHaveBeenCalled();
  });

  it('adds a valid header once and trims name and value', async () => {
    act(() => sheet.startAdd());
    act(() => sheet.change({ name: ' X-Custom ', value: ' value-1 ' }));
    await act(async () => {
      sheet.submit();
      sheet.submit();
    });
    expect(setExtraHeaders).toHaveBeenCalledTimes(1);
    expect(setExtraHeaders).toHaveBeenCalledWith({
      'CommandCode-Session-Id': 'uuid-1',
      'X-Trace': 'trace-1',
      'X-Custom': 'value-1',
    });
    expect(sheet.state?.open).toBe(false);
  });

  it('renames a header atomically while preserving order', async () => {
    act(() => sheet.startEdit('CommandCode-Session-Id', 'uuid-1'));
    act(() => sheet.change({ name: 'CommandCode-Session-ID', value: ' uuid-2 ' }));
    expect(sheet.hasError).toBe(false);
    await act(async () => {
      sheet.submit();
    });
    expect(setExtraHeaders).toHaveBeenCalledTimes(1);
    expect(Object.entries(setExtraHeaders.mock.calls[0]![0])).toEqual([
      ['CommandCode-Session-ID', 'uuid-2'],
      ['X-Trace', 'trace-1'],
    ]);
  });

  it('keeps a failed edit open for retry', async () => {
    setExtraHeaders.mockResolvedValueOnce(false);
    act(() => sheet.startEdit('X-Trace', 'trace-1'));
    act(() => sheet.change({ value: 'trace-2' }));
    await act(async () => {
      sheet.submit();
    });
    expect(setExtraHeaders).toHaveBeenCalledTimes(1);
    expect(sheet.state).toMatchObject({ open: true, name: 'X-Trace', value: 'trace-2' });

    await act(async () => {
      sheet.submit();
    });
    expect(setExtraHeaders).toHaveBeenCalledTimes(2);
    expect(sheet.state?.open).toBe(false);
  });

  it('removes only an existing header', async () => {
    act(() => sheet.startAdd());
    act(() => sheet.remove());
    expect(setExtraHeaders).not.toHaveBeenCalled();

    act(() => sheet.startEdit('CommandCode-Session-Id', 'uuid-1'));
    await act(async () => {
      sheet.remove();
    });
    expect(setExtraHeaders).toHaveBeenCalledWith({ 'X-Trace': 'trace-1' });
  });
});
