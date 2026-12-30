#pragma once

#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

typedef struct CherrySpeech CherrySpeech;
// A null words path selects the Mandarin frontend. No paths are resolved by the native engine.
CherrySpeech *cherry_open_chibi(const char *voice, const char *yomi, const char *words);
CherrySpeech *cherry_open_kitten(const char *model);

// Outputs are borrowed until the next call or close. Copy before leaving the serial speech queue.
const uint8_t *cherry_chibi_wav(CherrySpeech *engine, const char *text, const char *voice, size_t *size);
const uint8_t *cherry_kitten_pcm(CherrySpeech *engine, const uint8_t *tokens, size_t count,
                                 const uint8_t *style, size_t styleSize, size_t *size);
void cherry_close_speech(CherrySpeech *engine);

#ifdef __cplusplus
}
#endif
