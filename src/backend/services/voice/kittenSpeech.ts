import { File } from 'expo-file-system';
import { unzipSync } from 'fflate/browser';

import { VoiceError } from '@/shared/contracts/voice';
import { safeParseJson } from '@/shared/utils/safeParseJson';

import type { SpeechRequest } from './engines';
import type { SpeechAdapter } from './offlineSpeech';
import { pcmHeader } from './pcmWave';
import { KITTEN_ASSETS } from './speechAssets';

// Pico's US CMU lexicon encodes vowels and stress in the model's own alphabet.
// Spell unknown words and initialisms rather than dropping them or calling a remote service.
const LETTER_NAMES = [
  'ˈA',
  'bˈi',
  'sˈi',
  'dˈi',
  'ˈi',
  'ˈɛf',
  'ʤˈi',
  'ˈAʧ',
  'ˈI',
  'ʤˈA',
  'kˈA',
  'ˈɛl',
  'ˈɛm',
  'ˈɛn',
  'ˈO',
  'pˈi',
  'kjˈu',
  'ˈɑɹ',
  'ˈɛs',
  'tˈi',
  'jˈu',
  'vˈi',
  'dˈʌbᵊljˌu',
  'ˈɛks',
  'wˈI',
  'zˈi',
];
const SMALL =
  'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(
    ' ',
  );
const TENS = 'zero ten twenty thirty forty fifty sixty seventy eighty ninety'.split(' ');
const SCALES = [
  [1_000_000_000, 'billion'],
  [1_000_000, 'million'],
  [1_000, 'thousand'],
  [100, 'hundred'],
] as const;

function cardinal(n: number): string {
  if (n < 20) return SMALL[n]!;
  for (const [unit, name] of SCALES) {
    if (n < unit) continue;
    const head = cardinal(Math.floor(n / unit)) + ' ' + name;
    return n % unit ? head + ' ' + cardinal(n % unit) : head;
  }
  const tens = TENS[Math.floor(n / 10)]!;
  return n % 10 ? tens + ' ' + SMALL[n % 10] : tens;
}

function numberWords(value: string) {
  const [integer = '', fraction] = value.replaceAll(',', '').split('.');
  const digits = (s: string) => Array.from(s, (c) => SMALL[Number(c)]).join(' ');
  const head =
    integer.length > 12 || /^0\d/.test(integer) ? digits(integer) : cardinal(Number(integer));
  return fraction ? head + ' point ' + digits(fraction) : head;
}

type Lexicon = Readonly<Record<string, string>>;
function pronunciation(word: string, dictionary: Lexicon) {
  const key = word.toLowerCase();
  if (!/^[A-Z]{2,5}$/.test(word) && Object.hasOwn(dictionary, key)) return dictionary[key]!;
  return Array.from(key, (c) => LETTER_NAMES[c.charCodeAt(0) - 97])
    .filter(Boolean)
    .join(' ');
}

// Split after pronunciation expansion, so numbers, long identifiers and a whole English word
// can never overflow the model's 510-token limit or get cut in the middle of a phoneme.
export function kittenPhrases(text: string, dictionary: Lexicon): string[] {
  const normalized = text
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/[’‘]/g, "'")
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    // A hyphen in a date or identifier is not a leading sign.
    .replace(
      /(^|[^\p{L}\p{N}])([-−+])(?=\d)/gu,
      (_, prefix: string, sign: string) => prefix + (sign === '+' ? ' plus ' : ' minus '),
    )
    .replace(/(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?/g, (value) => ' ' + numberWords(value) + ' ')
    .replaceAll('%', ' percent ')
    .replaceAll('&', ' and ');
  const chunks: string[] = [];
  let current = '';
  const flush = () => {
    if (current) chunks.push(current);
    current = '';
  };
  for (const match of normalized.matchAll(/[A-Za-z]+(?:'[A-Za-z]+)*|[.!?,;:…—\n]/g)) {
    const token = match[0];
    if (!/^[a-z]/i.test(token)) {
      if (current && token !== '\n') current = current.replace(/[,;:—]$/, '') + token;
      if (/[.!?…\n]/.test(token)) flush();
      continue;
    }
    const phonemes = pronunciation(token, dictionary);
    for (const piece of phonemes.split(' ')) {
      if (!piece) continue;
      // Limit non-interruptible work and startup delay even in unpunctuated paragraphs.
      if (current.length + piece.length + 1 > 160) flush();
      current += (current ? ' ' : '') + piece;
    }
  }
  flush();
  return chunks;
}

const STYLE_COLUMNS = 256;
const STYLE_ROWS = 510;
const STYLE_BYTES = STYLE_COLUMNS * Float32Array.BYTES_PER_ELEMENT;

/** The pinned voice archive contains four little-endian float32 NPY v1 matrices. */
function kittenStyles(voices: Record<string, Uint8Array>, voiceId: string) {
  const name = voiceId + '.npy';
  const matrix = voices[name];
  if (!matrix || matrix[0] !== 0x93 || matrix[6] !== 1 || matrix[8] !== 118 || matrix[9] !== 0)
    throw new VoiceError('invalid-voice', 'Invalid Pico voice matrix.');
  return (tokenCount: number) => {
    const start = 128 + (tokenCount - 1) * STYLE_BYTES;
    return matrix.slice(start, start + STYLE_BYTES);
  };
}

async function readTable<T extends number | string>(uri: string, signal: AbortSignal) {
  const text = await new File(uri).text();
  signal.throwIfAborted();
  const parsed = safeParseJson(text);
  if (
    !parsed.ok ||
    !parsed.value ||
    typeof parsed.value !== 'object' ||
    Array.isArray(parsed.value)
  )
    throw new VoiceError('failed', 'Invalid Pico data.');
  // Table contents are pinned by SHA-256 and verified before the package can be leased.
  return parsed.value as Readonly<Record<string, T>>;
}

async function readKittenData(uri: string, signal: AbortSignal) {
  const [vocab, archive, lexicon] = await Promise.all([
    readTable<number>(uri + KITTEN_ASSETS.vocab.name, signal),
    new File(uri + KITTEN_ASSETS.voices.name).bytes(),
    readTable<string>(uri + KITTEN_ASSETS.lexicon.name, signal),
  ]);
  signal.throwIfAborted();
  const voices = unzipSync(archive, {
    filter: (entry) =>
      entry.name.endsWith('.npy') && entry.originalSize === 128 + STYLE_BYTES * STYLE_ROWS,
  });
  return { uri, vocab, voices, lexicon };
}

/** Only the current verified pack is reusable. Bound the lifetime of the large US dictionary. */
export function createKittenSpeech() {
  let cached: Awaited<ReturnType<typeof readKittenData>> | undefined;
  let expiry: ReturnType<typeof setTimeout> | undefined;

  function clear() {
    clearTimeout(expiry);
    cached = undefined;
  }

  async function prepare(
    uri: string,
    id: string,
    { text, signal }: SpeechRequest,
    synthesize: (tokens: Uint8Array, style: Uint8Array) => Promise<Uint8Array>,
  ) {
    signal.throwIfAborted();
    const data = cached?.uri === uri ? cached : await readKittenData(uri, signal);
    signal.throwIfAborted();
    const style = kittenStyles(data.voices, id);
    clearTimeout(expiry);
    cached = data;
    expiry = setTimeout(clear, 60_000);
    const { vocab, lexicon } = data;
    const chunks = kittenPhrases(text, lexicon);
    if (!chunks.length) throw new VoiceError('failed', 'No English text to read.');
    return {
      chunks,
      async synthesize(phrase: string) {
        // Kitten TTS 2 uses a leading pad, an ellipsis end marker, and a final pad.
        const ids = Array.from(phrase, (c) => vocab[c]);
        const tokens = Uint8Array.from([0, ...ids, 10, 0]);
        if (tokens.length > STYLE_ROWS)
          throw new VoiceError('failed', 'Pico input exceeds the model limit.');
        const pcm = await synthesize(tokens, style(tokens.length));
        const header = pcmHeader(pcm.byteLength, 24_000);
        const wav = new Uint8Array(header.length + pcm.byteLength);
        wav.set(header);
        wav.set(pcm, header.length);
        return wav;
      },
    };
  }

  const connect: SpeechAdapter['connect'] = (native) => {
    const open = native.openKittenSpeech?.bind(native);
    const synthesize = native.synthesizeKittenSpeech?.bind(native);
    if (!open || !synthesize) return undefined;
    return async (uri, id, request) => {
      const speech = await prepare(uri, id, request, synthesize);
      const path = decodeURIComponent(new URL(uri).pathname);
      return { ...speech, open: () => open(path + KITTEN_ASSETS.model.name) };
    };
  };
  return { assets: Object.values(KITTEN_ASSETS), prepare, clear, connect };
}
