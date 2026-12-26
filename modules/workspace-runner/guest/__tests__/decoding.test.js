import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { TextDecoder, TextEncoder } from 'node:util';
import { runInNewContext } from 'node:vm';

function decoder(encoding, options) {
  const scope = { TextDecoder, TextEncoder };
  runInNewContext(readFileSync(join(__dirname, '../decoding.js'), 'utf8'), scope);
  return new scope.TextDecoder(encoding, options);
}

it('keeps partial UTF-8 between chunks and honors a file view offset', () => {
  const bytes = new TextEncoder().encode('x上海🍒y');
  for (let i = 1; i < bytes.length - 1; i++) {
    const reader = decoder('utf-8', { fatal: true });
    const head = reader.decode(bytes.subarray(1, i), { stream: true });
    expect(head + reader.decode(bytes.subarray(i, -1))).toBe('上海🍒');
  }
});

it('reports an incomplete final sequence and preserves raw Latin-1 bytes', () => {
  const reader = decoder('utf-8', { fatal: true });
  expect(reader.decode(Uint8Array.of(0xe6), { stream: true })).toBe('');
  expect(() => reader.decode()).toThrow('Invalid UTF-8');
  expect(decoder('latin1').decode(Uint8Array.of(0, 128, 255))).toBe('\x00\x80\xff');
});
