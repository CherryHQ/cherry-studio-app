import { createRef, useImperativeHandle } from 'react';
import type { ViewInstance } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { shareFile, shareTextFile, useSaveImagesToPhotos } from '@/frontend/appShell/fileExport';
import { captureViewToPng } from '@/frontend/utils/capturePng';

import { useFullscreenExportActions } from '../useFullscreenExportActions';

jest.mock('@cherrystudio/ui/components', () => ({
  useToast: () => ({ toast: { show: jest.fn() } }),
}));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn() }));
jest.mock('@/frontend/appShell/fileExport', () => ({
  shareFile: jest.fn(),
  shareTextFile: jest.fn(),
  useSaveImagesToPhotos: jest.fn(),
}));
jest.mock('@/frontend/utils/capturePng', () => ({ captureViewToPng: jest.fn() }));
jest.mock('@/shared/core/logger/LoggerService', () => ({
  loggerService: { withContext: () => ({ warn: jest.fn() }) },
}));

const shareFallbackText = {
  filename: 'chart.csv',
  mediaType: 'text/csv',
  text: 'Label,Count\nA,1',
};
const actions = createRef<ReturnType<typeof useFullscreenExportActions>>();
const save = jest.fn<Promise<void>, Parameters<ReturnType<typeof useSaveImagesToPhotos>>>();
let renderer: ReactTestRenderer | undefined;

function Probe() {
  const viewer = useFullscreenExportActions({ filenameBase: 'chart', shareFallbackText });
  useImperativeHandle(actions, () => viewer);
  useImperativeHandle(viewer.captureRef, () => ({}) as ViewInstance, []);
  return null;
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(useSaveImagesToPhotos).mockReturnValue(save);
  act(() => {
    renderer = create(<Probe />);
  });
});

afterEach(() => {
  act(() => renderer?.unmount());
  renderer = undefined;
});

test('shares the original text file when native capture fails', async () => {
  jest.mocked(captureViewToPng).mockRejectedValueOnce(new Error('capture failed'));
  await act(async () => actions.current!.onShare());
  expect(shareFile).not.toHaveBeenCalled();
  expect(shareTextFile).toHaveBeenCalledTimes(1);
  const [read] = jest.mocked(shareTextFile).mock.calls[0];
  await expect(read()).resolves.toEqual(shareFallbackText);
});

test('releases a captured image without reopening sharing when the chooser is cancelled', async () => {
  const release = jest.fn();
  jest.mocked(captureViewToPng).mockResolvedValueOnce({ uri: 'file:///chart.png', release });
  jest.mocked(shareFile).mockRejectedValueOnce(new Error('cancelled'));
  await act(async () => actions.current!.onShare());
  expect(shareFile).toHaveBeenCalledTimes(1);
  expect(shareTextFile).not.toHaveBeenCalled();
  expect(release).toHaveBeenCalledTimes(1);
});

test('releases a late screenshot when the viewer unmounts before the save can read it', async () => {
  const controller = new AbortController();
  const pending = Promise.withResolvers<Awaited<ReturnType<typeof captureViewToPng>>>();
  const release = jest.fn();
  let result: unknown;
  save.mockImplementationOnce(async (read) => {
    result = await read(controller.signal);
  });
  jest.mocked(captureViewToPng).mockReturnValueOnce(pending.promise);
  act(() => actions.current!.onSaveImage());
  act(() => renderer!.unmount());
  renderer = undefined;
  controller.abort();
  pending.resolve({ uri: 'file:///late.png', release });
  await save.mock.results[0].value;
  expect(result).toBeNull();
  expect(release).toHaveBeenCalledTimes(1);
});
