import type { VoiceModelManifest } from './voiceModel';

/** SenseVoiceSmall INT8; immutable revision and byte hashes, shared by iOS and Android. */
const MODEL_ORIGIN =
  'https://www.modelscope.cn/models/pengzhendong/sherpa-onnx-sense-voice-zh-en-ja-ko-yue/resolve/73eca47697f980daa3d16112404174b6b950b514';
const GLOBAL_MODEL_ORIGIN =
  'https://huggingface.co/csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17/resolve/2365baeacb507f821a0c8120fcee3d484dba7a07';

export const SENSE_VOICE_MANIFEST = {
  directory: 'sensevoice-int8-2024-07-17',
  files: [
    {
      name: 'model.int8.onnx',
      bytes: 239_233_841,
      sha256: 'c71f0ce00bec95b07744e116345e33d8cbbe08cef896382cf907bf4b51a2cd51',
    },
    {
      name: 'tokens.txt',
      bytes: 315_894,
      sha256: 'f449eb28dc567533d7fa59be34e2abca8784f771850c78a47fb731a31429a1dc',
    },
  ],
  // Both mirrors serve the same pinned bytes, so changing regions preserves the installation.
  source({ name }, region) {
    return { url: `${region === 'CN' ? MODEL_ORIGIN : GLOBAL_MODEL_ORIGIN}/${name}` };
  },
} as const satisfies VoiceModelManifest;
