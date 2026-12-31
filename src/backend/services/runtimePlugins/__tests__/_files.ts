import * as FileSystem from 'expo-file-system/legacy';

import { hashLocalFile } from '@/backend/services/file/hash';
import { sha256HexOfText } from '@/shared/utils/sha256';

import { base, manifest } from './_fixtures';

export const directory = 'file:///private/profile/runtime';
export const catalogText = JSON.stringify(manifest);
export const catalogPin = {
  tag: 'runtime-1',
  name: 'catalog.json',
  bytes: catalogText.length,
  sha256: sha256HexOfText(catalogText),
};
const assets = [catalogPin, base.host, base.kernel, base.rootfs];
export const bundle = {
  directory: 'file:///Cherry.app/CherryWorkspace.bundle',
  version: base.version,
  digests: assets.map((asset) => asset.sha256),
  restore: undefined,
};
export const bundleUri = (digest: string) => `${bundle.directory}/${digest}`;
export const objectUri = (digest: string) => `${directory}/objects/${digest}`;
type Stored = { bytes: number; digest: string; text?: string };

/** Model process restarts by keeping the files while recreating their owner. */
export function createDisk() {
  const contents = new Map<string, Stored>();
  const requests: string[] = [];
  for (const { sha256, bytes } of assets)
    contents.set(bundleUri(sha256), {
      bytes,
      digest: sha256,
      ...(sha256 === catalogPin.sha256 ? { text: catalogText } : {}),
    });
  const receive = jest.fn(async (digest: string): Promise<Stored> => ({ bytes: 10, digest }));
  const cancel = jest.fn(async () => {});
  const read = (uri: string) => {
    const file = contents.get(uri);
    if (!file) throw new Error('Missing file');
    return file;
  };
  jest
    .mocked(FileSystem.getInfoAsync)
    .mockImplementation(async (uri) =>
      contents.has(uri)
        ? { exists: true, isDirectory: false, uri, size: read(uri).bytes, modificationTime: 1 }
        : { exists: false, isDirectory: false, uri },
    );
  jest.mocked(hashLocalFile).mockImplementation(async (uri) => read(uri).digest);
  jest.mocked(FileSystem.readAsStringAsync).mockImplementation(async (uri) => read(uri).text ?? '');
  jest.mocked(FileSystem.moveAsync).mockImplementation(async ({ from, to }) => {
    const keys = [...contents.keys()].filter((key) => key === from || key.startsWith(from + '/'));
    if (!keys.length) throw new Error('Missing source');
    for (const key of keys) {
      contents.set(to + key.slice(from.length), read(key));
      contents.delete(key);
    }
  });
  jest.mocked(FileSystem.deleteAsync).mockImplementation(async (uri) => {
    for (const key of contents.keys()) {
      if (key === uri || key.startsWith(uri + '/')) contents.delete(key);
    }
  });
  jest.mocked(FileSystem.createDownloadResumable).mockImplementation(
    (url, partial, _options, report) =>
      ({
        async downloadAsync() {
          requests.push(url);
          const digest = partial
            .split('/')
            .at(-1)!
            .replace(/\.part$/, '');
          const file = await receive(digest);
          contents.set(partial, file);
          report?.({ totalBytesWritten: file.bytes, totalBytesExpectedToWrite: file.bytes });
          return { status: 200 };
        },
        cancelAsync: cancel,
      }) as unknown as FileSystem.DownloadResumable,
  );
  return { contents, requests, receive, cancel };
}
