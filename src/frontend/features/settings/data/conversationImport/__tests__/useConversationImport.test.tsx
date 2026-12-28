import { type EffectCallback, useEffect } from 'react';
import { Platform } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { useConversationImport } from '../useConversationImport';

const mockPick = jest.fn();
const mockPrepare = jest.fn();
const mockDelete = jest.fn();

jest.mock('expo-document-picker', () => ({
  getDocumentAsync: (options: unknown) => mockPick(options),
}));
jest.mock('expo-file-system', () => ({
  Paths: { cache: { uri: 'file:///cache/' } },
  File: class {
    exists = true;
    delete = mockDelete;
  },
}));
jest.mock('expo-router', () => ({
  useFocusEffect: (effect: EffectCallback) =>
    jest.requireActual('react').useEffect(effect, [effect]),
}));
jest.mock('@/frontend/data/BackendProvider', () => ({
  useBackendModule: () => ({ prepareFiles: mockPrepare }),
}));
jest.mock('@/frontend/hooks/useBackupState', () => ({
  useBackupState: () => ({ state: { phase: 'idle' } }),
}));

afterEach(() => {
  jest.restoreAllMocks();
  jest.clearAllMocks();
});

test.each([
  ['android', 'content://provider/export', false],
  ['android', 'file:///cache/borrowed.json', false],
  ['ios', 'file:///cache/picker.json', true],
] as const)(
  'selects %s files and only releases picker-owned copies of %s',
  async (os, uri, copy) => {
    jest.replaceProperty(Platform, 'OS', os);
    const assets = [{ uri, name: 'history.json', size: 123 }];
    mockPick.mockResolvedValue({ canceled: false, assets });
    mockPrepare.mockResolvedValue({ preview: { source: 'chatgpt' }, dispose: jest.fn() });
    let selectFiles!: () => void;
    function Probe() {
      const importer = useConversationImport('chatgpt');
      useEffect(() => {
        selectFiles = importer.selectFiles;
      });
      return null;
    }
    let renderer!: ReactTestRenderer;
    act(() => {
      renderer = create(<Probe />);
    });
    try {
      await act(async () => selectFiles());
      expect(mockPick).toHaveBeenCalledWith(
        expect.objectContaining({ multiple: true, copyToCacheDirectory: copy }),
      );
      expect(mockPrepare).toHaveBeenCalledWith(assets, expect.anything());
      expect(mockDelete).toHaveBeenCalledTimes(copy ? 1 : 0);
    } finally {
      act(() => renderer.unmount());
    }
  },
);
