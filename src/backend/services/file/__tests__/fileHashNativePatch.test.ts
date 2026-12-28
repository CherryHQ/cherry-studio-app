import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const swiftDir = join(
  dirname(require.resolve('@preeternal/react-native-file-hash/package.json')),
  'ios/Engines/Native/Swift',
);
const fileHashSwift = readFileSync(join(swiftDir, 'FileHash.swift'), 'utf8');
const streamSupportSwift = readFileSync(join(swiftDir, 'FileHashStreamSupport.swift'), 'utf8');

// Upgrade guard for the iOS SHA-256 loop. 3.0.3 upstreamed per-chunk cancellation and error
// propagation into FileHashStreamSupport.forEachChunk, retiring our local patch.
test('iOS file hashing checks cancellation per chunk and propagates read errors', () => {
  const processFile = fileHashSwift
    .split('private func processFile<H: HashFunction>(')[1]
    ?.split('private func processFileHMAC(')[0];

  expect(processFile).toContain('try FileHashStreamSupport.forEachChunk(');
  expect(processFile).toContain('checkCancellation: { try self.throwIfCancelled(operation) }');
  expect(streamSupportSwift).toContain(
    'while try autoreleasepool(invoking: { () throws -> Bool in',
  );
  expect(streamSupportSwift).toContain('try checkCancellation()');
  expect(streamSupportSwift).toContain('guard let data = try reader.read(upToCount: chunkSize)');
  expect(streamSupportSwift).not.toContain('try? reader.read');
});
