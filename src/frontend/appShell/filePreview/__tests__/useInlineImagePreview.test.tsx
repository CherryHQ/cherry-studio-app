import { useLayoutEffect } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { useInlineImagePreview } from '../useInlineImagePreview';

const mockShow = jest.fn();
const mockPrepare = jest.fn();
const mockNavigate = jest.fn();
const mockOpen = jest.fn();
jest.mock('@cherrystudio/ui/components', () => ({
  useToast: () => ({ toast: { show: mockShow } }),
  useOverlayNavigation: () => ({ prepareForNavigation: mockNavigate }),
}));
jest.mock('@/frontend/i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }));
jest.mock('../prepareTemporaryFilePreview', () => ({
  prepareTemporaryFilePreview: (...args: unknown[]) => mockPrepare(...args),
}));
jest.mock('../temporaryFilePreview', () => ({
  openTemporaryFilePreview: (file: unknown) => mockOpen(file),
}));

const url = 'data:image/png;base64,AAAA';
let preview: ReturnType<typeof useInlineImagePreview>;
let renderer: ReactTestRenderer;
function Harness() {
  const open = useInlineImagePreview();
  useLayoutEffect(() => {
    preview = open;
  });
  return null;
}

beforeEach(() => {
  jest.clearAllMocks();
  act(() => {
    renderer = create(<Harness />);
  });
});
afterEach(() => act(() => renderer.unmount()));

test('ignores other image sources and hands a single preview off across tool sheet dismissal', async () => {
  await preview('https://example.org/image.png');
  await preview('file:///private/image.png');
  expect(mockPrepare).not.toHaveBeenCalled();
  const file = { release: jest.fn() };
  mockPrepare.mockResolvedValueOnce(file);
  mockNavigate.mockImplementationOnce(async (signal: AbortSignal) => {
    act(() => renderer.update(<></>));
    return !signal.aborted;
  });
  await Promise.all([preview(url), preview('data:image/png;base64,BBBB')]);
  expect(mockPrepare).toHaveBeenCalledTimes(1);
  expect(mockOpen).toHaveBeenCalledWith(file);
  expect(file.release).not.toHaveBeenCalled();
});

test('releases on blocked navigation and allows retry after a decode failure', async () => {
  const file = { release: jest.fn() };
  mockPrepare.mockRejectedValueOnce(new Error('Invalid image')).mockResolvedValueOnce(file);
  mockNavigate.mockResolvedValueOnce(false);
  await preview(url);
  expect(mockShow).toHaveBeenCalledWith({ label: 'fileViewer.previewFailed', variant: 'danger' });
  await preview(url);
  expect(mockOpen).not.toHaveBeenCalled();
  expect(file.release).toHaveBeenCalledTimes(1);
});

test('retiring the owner before preparation completes cancels navigation and releases late bytes', async () => {
  const file = { release: jest.fn() };
  mockPrepare.mockResolvedValueOnce(file);
  const opening = preview(url);
  act(() => renderer.update(<></>));
  await opening;
  expect(mockNavigate).not.toHaveBeenCalled();
  expect(mockShow).not.toHaveBeenCalled();
  expect(file.release).toHaveBeenCalledTimes(1);
});
