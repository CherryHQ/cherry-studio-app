import type { NetworkRegion } from '@/backend/services/region';
import type { VOICE_ENGINE_DEFINITIONS } from '@/shared/contracts/voice';

import type { VoiceAsset } from './voiceModel';

type MiliSpeechVoiceId = (typeof VOICE_ENGINE_DEFINITIONS.mili.voices)[number]['id'];

function mirrored(url: string, raw = false) {
  const path = new URL(url).pathname;
  // Sufy serves small non-LFS dictionaries via raw, not resolve.
  const sufy = raw ? path.replace('/resolve/', '/raw/') : path;
  return { url, mirrors: ['https://hf-mirror.com' + path, 'https://hf-cdn.sufy.com' + sufy] };
}

// Q8_0, zh-l1-1. The revision and LFS digests pin both the voice and its prosody frontend.
const REVISION = '5e3e9c79d4d21f04d1265e3c804919a327c05246';
const ORIGIN = `https://huggingface.co/kevinzhow/mili-tts/resolve/${REVISION}`;
export const MILI_DIRECTORY = `mili-tts-${REVISION.slice(0, 8)}`;
export const MILI_YOMI = {
  name: 'mili-yomi-zh-q8_0.gguf',
  bytes: 3_003_648,
  sha256: 'fb2c694ef77499d2764ba3dc23f904cedc418f1d611543b41b36e54754bfa476',
  ...mirrored(`${ORIGIN}/mili-yomi-zh/mili-yomi-zh-q8_0.gguf`),
};

const VOICE_FILES = {
  suqing: {
    bytes: 5_054_720,
    sha256: '4bb9cca9b5d9ebbce627920893adddd4f0a4cd34e7c550fa536871c3f342db2b',
  },
  linxi: {
    bytes: 5_054_688,
    sha256: 'da0a7b9c4b30d4b363b5b02187fe316e71d80d660d1d8cbb46a58a53bbb7bc97',
  },
  luchuan: {
    bytes: 5_054_720,
    sha256: '52a472d3fd8bb9e5ace8933175054f165fe993551ee9b67573cf2f334b129ddc',
  },
} as const satisfies Record<MiliSpeechVoiceId, { bytes: number; sha256: string }>;

export function miliVoiceAsset(id: MiliSpeechVoiceId) {
  const name = `mili-tts-zh-${id}-q8_0.gguf`;
  return { ...VOICE_FILES[id], name, ...mirrored(`${ORIGIN}/mili-tts-zh/${name}`) };
}

// Japanese and English each include every voice for that language. File names stay flat on disk.
const CHIBI_REVISION = 'f1d97065f3bd87586e2af41aef24e9acc8569c95';
const YOMI_REVISION = 'd76d99c3c193db5bdd3086cb1723e80fb70749fd';
const CHIBI_ORIGIN = 'https://huggingface.co/simulacra-inc/chibi-tts/resolve/' + CHIBI_REVISION;
const YOMI_ORIGIN = 'https://huggingface.co/simulacra-inc/chibi-yomi/resolve/' + YOMI_REVISION;
export const CHIBI_DIRECTORY =
  'chibi-tts-' + CHIBI_REVISION.slice(0, 8) + '-' + YOMI_REVISION.slice(0, 8);

export const CHIBI_ASSETS = {
  voice: {
    name: 'chibi-tts-int8.gguf',
    bytes: 5_050_656,
    sha256: '38b778d93e4defa6567f4ecf976be129b7e39ae456b16996d4a2fe670a248b66',
    ...mirrored(CHIBI_ORIGIN + '/chibi-runtime/chibi-tts-int8.gguf'),
  },
  yomi: {
    name: 'chibi-yomi-int4.gguf',
    bytes: 6_764_960,
    sha256: 'a3257c28c7c8666c9918bcd59e9865098d94382af58bb515198816bade85a873',
    ...mirrored(YOMI_ORIGIN + '/chibi-runtime/chibi-yomi-int4.gguf'),
  },
  words: {
    name: 'words.tsv',
    bytes: 193_974,
    sha256: '81fe65501b38d1428b8b23b721163d4cd80a2add9789f30fa1b66f799c0e5c3e',
    ...mirrored(YOMI_ORIGIN + '/words.tsv', true),
  },
} as const;

const KITTEN_REVISION = 'a5632deac7d92f6178db814d933eba746a97f2dc';
const KITTEN_ORIGIN =
  'https://huggingface.co/KittenML/kitten-tts-2-pico/resolve/' + KITTEN_REVISION;
const KITTEN_CN =
  'https://www.modelscope.cn/models/KittenML/kitten-tts-2-pico/resolve/df909c3a9a04318ebb9698a31ea7719d8e6b0b30';
export const KITTEN_DIRECTORY = 'kitten-tts-2-pico-en-' + KITTEN_REVISION.slice(0, 8);
function kittenSources(path: string) {
  const url = KITTEN_ORIGIN + path;
  return {
    url,
    mirrors: [KITTEN_CN + path, url.replace('https://huggingface.co/', 'https://hf-mirror.com/')],
  };
}
export const KITTEN_ASSETS = {
  model: {
    name: 'kitten_tts_2_pico_en.onnx',
    bytes: 7_953_526,
    sha256: '1968e082b71154a1e0e64ebea01d659b75683729b23869d021e183364dcd338a',
    ...kittenSources('/kitten_tts_2_pico_en.onnx'),
  },
  voices: {
    name: 'voices_en.npz',
    bytes: 2_089_952,
    sha256: '48496124eef320b70ccf741d871e401889597d5e14e15e6b2116bdc6100f1a0c',
    ...kittenSources('/voices_en.npz'),
  },
  lexicon: {
    name: 'cmu_misaki_us.json',
    bytes: 3_418_388,
    sha256: 'ae564e1a76df3501058a5ec99d135d016759c9475042fb6c3811374daee1ef04',
    ...kittenSources('/g2p/cmu_misaki_us.json'),
  },
  vocab: {
    name: 'vocab.json',
    bytes: 1_313,
    sha256: 'f96ba7baac25095152c28d9d23bca33685cd7411aad802f9fb1c9a3d2b06d046',
    ...kittenSources('/vocab.json'),
  },
} as const;

/** The download owner remembers a failed source index across files of the same package. */
export function getSpeechAssets(
  assets: readonly VoiceAsset[],
  region: NetworkRegion,
): readonly VoiceAsset[] {
  return region === 'CN' ? assets : assets.map((asset) => ({ ...asset, mirrors: undefined }));
}
