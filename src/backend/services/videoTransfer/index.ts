import { randomUUID } from 'expo-crypto';
import { File, Paths } from 'expo-file-system';

import type { CreationService } from '@/backend/data/services/creation';
import type { fileContent } from '@/backend/services/file';
import { writeZipFile, type ZipWriteEntry } from '@/backend/utils/zipWriter';
import type { VideoTransfer, VideoTransferModule } from '@/shared/contracts/videoTransfer';

import { describeTransfer } from './manifest';

export function createVideoTransferModule(
  files: Pick<typeof fileContent, 'resolve'>,
  receipts: Pick<CreationService, 'findUniqueVideoByOutput'>,
): VideoTransferModule {
  async function inventory(input: VideoTransfer, signal: AbortSignal) {
    const paths = new Map<string, File>();
    const review = await describeTransfer(
      input,
      async (id) => {
        signal.throwIfAborted();
        const source = await files.resolve(id);
        if (!source?.uri.startsWith('file:///')) throw new Error('Missing transfer source');
        const file = new File(source.uri);
        if (!file.exists || file.size !== source.entry.size)
          throw new Error('Invalid transfer size');
        paths.set(id, file);
        return source.entry;
      },
      (id) => {
        signal.throwIfAborted();
        return receipts.findUniqueVideoByOutput(id);
      },
    );
    signal.throwIfAborted();
    return { paths, review };
  }
  return {
    async review(input, signal) {
      return (await inventory(input, signal)).review;
    },
    async prepare(input, expected, signal) {
      const { paths, review } = await inventory(input, signal);
      if (
        review.json !== expected.json ||
        JSON.stringify(review.members) !== JSON.stringify(expected.members)
      )
        throw new Error('Transfer changed after review');
      const archive = review.members.length > 0;
      const extension = archive ? 'zip' : 'json';
      const output = new File(Paths.cache, `handoff-${randomUUID()}.${extension}`);
      const release = () => {
        try {
          if (output.exists) output.delete();
        } catch {
          // The share service retains a separate copy for the receiving application.
        }
      };
      try {
        if (archive) {
          const entries: ZipWriteEntry[] = [
            { name: 'edit.json', bytes: new TextEncoder().encode(review.json), compression: 1 },
            ...review.members.map(({ fileId, name, size }): ZipWriteEntry => ({
              name,
              file: paths.get(fileId)!,
              compression: 'store',
              expectedSize: size,
            })),
          ];
          // The shared streaming writer uses classic ZIP (16-bit entry count, 32-bit offsets).
          if (entries.length >= 0xffff) throw new Error('Too many files');
          await writeZipFile(output, entries, {
            signal,
            limit: { bytes: 0xfffffffe, error: () => new Error('ZIP64 required') },
          });
        } else {
          await output.write(review.json);
        }
        signal.throwIfAborted();
        return {
          file: {
            uri: output.uri,
            filename: `video-edit.${extension}`,
            mediaType: archive ? 'application/zip' : 'application/json',
          },
          release,
        };
      } catch {
        release();
        signal.throwIfAborted();
        throw new Error('Cannot prepare transfer');
      }
    },
  };
}
