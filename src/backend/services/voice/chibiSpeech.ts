import type { SpeechAdapter } from './offlineSpeech';
import { splitSpeechText } from './speechText';
import type { VoiceAsset } from './voiceModel';

/** Mandarin and Japanese share a native engine. The Japanese frontend also needs a dictionary. */
export function createChibiSpeech(files: {
  voice: VoiceAsset;
  yomi: VoiceAsset;
  words?: VoiceAsset;
}): SpeechAdapter {
  return {
    assets: Object.values(files),
    connect(native) {
      const open = native.openChibiSpeech?.bind(native);
      const synthesize = native.synthesizeChibiSpeech?.bind(native);
      if (!open || !synthesize) return undefined;
      return (uri, id, request) => {
        const path = decodeURIComponent(new URL(uri).pathname);
        const chunks = splitSpeechText(
          request.text.replaceAll(String.fromCharCode(0), ' '),
          60,
        ).filter((chunk) => /[\p{L}\p{N}]/u.test(chunk));
        return {
          chunks,
          open: () =>
            open(
              path + files.voice.name,
              path + files.yomi.name,
              files.words ? path + files.words.name : null,
            ),
          synthesize: (chunk) => synthesize(chunk, id),
        };
      };
    },
  };
}
