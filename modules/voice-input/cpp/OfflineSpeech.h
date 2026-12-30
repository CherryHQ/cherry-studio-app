#pragma once

#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

typedef struct CherrySpeech CherrySpeech;

// Only static error codes cross the bridge. Engine messages can include paths and user text.
typedef struct {
  CherrySpeech *handle;
  const char *error;
} CherrySpeechOpen;

// Copy borrowed audio before leaving the serial queue. The next synthesis or close frees it.
typedef struct {
  const uint8_t *bytes;
  size_t size;
  const char *error;
} CherrySpeechAudio;

// A null words path selects the Mandarin frontend.
CherrySpeechOpen cherry_open_chibi(const char *voice, const char *yomi, const char *words);
CherrySpeechOpen cherry_open_kitten(const char *model);
CherrySpeechAudio cherry_chibi_wav(CherrySpeech *engine, const char *text, const char *voice);
CherrySpeechAudio cherry_kitten_pcm(CherrySpeech *engine, const uint8_t *tokens, size_t count,
                                    const uint8_t *style, size_t styleSize);
void cherry_close_speech(CherrySpeech *engine);

#ifdef __cplusplus
}
#endif
