import { zipSync } from 'fflate/browser';

import { createKittenSpeech, kittenPhrases } from '../kittenSpeech';

let mockArchive: Uint8Array;
const mockRead = jest.fn(async (uri: string) =>
  uri.endsWith('/vocab.json') ? '{"h":50}' : '{"hello":"h"}',
);
jest.mock('expo-file-system', () => ({
  File: jest.fn((uri: string) => ({
    text: () => mockRead(uri),
    bytes: async () => mockArchive,
  })),
}));

test('English preserves signed numbers and percentages without turning identifier hyphens into signs', () => {
  const dictionary = { minus: 'm', plus: 'p', five: 'f', point: 'd', percent: 's', abc: 'a' };
  expect(kittenPhrases('-5% −5.5% +5 abc-5', dictionary)).toEqual(['m f s m f d f s p f a f']);
});

test('English expands numbers next to units and spells unrecognized words locally', () => {
  const dictionary = { twenty: 't', point: 'p', five: 'f', percent: 's', hello: 'h', zero: 'z' };
  expect(kittenPhrases('20MB, 20.5%! Hello 005.', dictionary)).toEqual([
    't ˈɛm bˈi, t p f s!',
    'h z z f.',
  ]);
  expect(kittenPhrases('Abe', {})).toEqual(['ˈA bˈi ˈi']);
  expect(kittenPhrases('…', dictionary)).toEqual([]);
});

test('English bounds long identifiers and repeated punctuation after phoneme expansion', () => {
  const chunks = kittenPhrases('hello' + ','.repeat(600) + ' ' + 'z'.repeat(500), { hello: 'h' });
  expect(chunks[0]).toMatch(/^h, zˈi/);
  expect(chunks.length).toBeGreaterThan(1);
  expect(chunks.every((chunk) => chunk.length <= 161)).toBe(true);
  expect(chunks.join(' ').split(' ').slice(1)).toEqual(Array(500).fill('zˈi'));
});

test('Pico selects the style row by padded token count and wraps the PCM at 24 kHz', async () => {
  const matrix = new Uint8Array(128 + 510 * 1024);
  matrix[0] = 0x93;
  matrix[6] = 1;
  matrix[8] = 118;
  matrix[128 + 3 * 1024] = 42;
  mockArchive = zipSync({ 'edith.npy': matrix }, { level: 0 });
  const synthesize = jest.fn(
    async (_tokens: Uint8Array, _style: Uint8Array) => new Uint8Array([1, 2, 3, 4]),
  );
  const request = {
    text: 'Hello',
    language: 'en-US',
    signal: new AbortController().signal,
  } as const;
  const kitten = createKittenSpeech();
  const speech = await kitten.prepare('file:///pack/', 'edith', request, synthesize);
  expect(speech.chunks).toEqual(['h']);
  const wave = await speech.synthesize('h');
  const [tokens, row] = synthesize.mock.calls[0]!;
  expect(tokens).toEqual(new Uint8Array([0, 50, 10, 0]));
  expect(row.byteLength).toBe(1024);
  expect(row[0]).toBe(42);
  const header = new DataView(wave.buffer);
  expect(header.getUint32(24, true)).toBe(24_000);
  expect(header.getUint32(28, true)).toBe(48_000);
  expect(header.getUint32(40, true)).toBe(4);
  expect([...wave.subarray(44)]).toEqual([1, 2, 3, 4]);
  await expect(kitten.prepare('file:///pack/', 'frank', request, synthesize)).rejects.toMatchObject(
    {
      code: 'invalid-voice',
    },
  );
  expect(mockRead).toHaveBeenCalledTimes(2);
  kitten.clear();
  await kitten.prepare('file:///pack/', 'edith', request, synthesize);
  expect(mockRead).toHaveBeenCalledTimes(4);
  kitten.clear();
});
