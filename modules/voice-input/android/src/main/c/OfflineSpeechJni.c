#include <jni.h>
#include <stdlib.h>
#include "OfflineSpeech.h"

static void fail(JNIEnv *env, const char *code) {
  if ((*env)->ExceptionCheck(env)) return;
  jclass type = (*env)->FindClass(env, "expo/modules/voiceinput/SpeechException");
  if (type) (*env)->ThrowNew(env, type, code);
}

// JNI's modified UTF-8 would corrupt supplementary characters. Kotlin supplies UTF-8 bytes.
static char *copy_utf8(JNIEnv *env, jbyteArray bytes) {
  jsize len = (*env)->GetArrayLength(env, bytes);
  char *value = malloc((size_t)len + 1);
  if (!value) {
    fail(env, "ERR_SPEECH_MEMORY");
    return NULL;
  }
  (*env)->GetByteArrayRegion(env, bytes, 0, len, (jbyte *)value);
  if ((*env)->ExceptionCheck(env)) {
    free(value);
    return NULL;
  }
  value[len] = 0;
  return value;
}

static jlong opened(JNIEnv *env, CherrySpeechOpen result) {
  if (result.error) fail(env, result.error);
  return (jlong)(intptr_t)result.handle;
}

static jbyteArray copy_audio(JNIEnv *env, CherrySpeechAudio audio) {
  if (!audio.bytes || !audio.size || audio.size > INT32_MAX) {
    fail(env, audio.error ? audio.error : "ERR_SPEECH_SYNTHESIS");
    return NULL;
  }
  jbyteArray bytes = (*env)->NewByteArray(env, (jsize)audio.size);
  if (bytes) (*env)->SetByteArrayRegion(env, bytes, 0, (jsize)audio.size, (const jbyte *)audio.bytes);
  return bytes;
}

JNIEXPORT jlong JNICALL
Java_expo_modules_voiceinput_SpeechNative_openChibi(
    JNIEnv *env, jclass clazz, jbyteArray voice, jbyteArray yomi, jbyteArray words) {
  char *model = copy_utf8(env, voice);
  char *frontend = model ? copy_utf8(env, yomi) : NULL;
  char *dictionary = frontend && words ? copy_utf8(env, words) : NULL;
  jlong handle = frontend && (!words || dictionary)
      ? opened(env, cherry_open_chibi(model, frontend, dictionary)) : 0;
  free(dictionary);
  free(frontend);
  free(model);
  return handle;
}

JNIEXPORT jlong JNICALL
Java_expo_modules_voiceinput_SpeechNative_openKitten(JNIEnv *env, jclass clazz, jbyteArray model) {
  char *path = copy_utf8(env, model);
  if (!path) return 0;
  jlong handle = opened(env, cherry_open_kitten(path));
  free(path);
  return handle;
}

JNIEXPORT jbyteArray JNICALL
Java_expo_modules_voiceinput_SpeechNative_synthesizeChibi(
    JNIEnv *env, jclass clazz, jlong handle, jbyteArray text, jbyteArray voice) {
  char *input = copy_utf8(env, text);
  char *name = input ? copy_utf8(env, voice) : NULL;
  jbyteArray audio = name
      ? copy_audio(env, cherry_chibi_wav((CherrySpeech *)(intptr_t)handle, input, name)) : NULL;
  free(name);
  free(input);
  return audio;
}

JNIEXPORT jbyteArray JNICALL
Java_expo_modules_voiceinput_SpeechNative_synthesizeKitten(
    JNIEnv *env, jclass clazz, jlong handle, jbyteArray tokens, jbyteArray style) {
  uint8_t ids[510], embedding[256 * sizeof(float)];
  jsize count = (*env)->GetArrayLength(env, tokens);
  if (count > sizeof(ids) || (*env)->GetArrayLength(env, style) != sizeof(embedding)) {
    fail(env, "ERR_SPEECH_INPUT");
    return NULL;
  }
  (*env)->GetByteArrayRegion(env, tokens, 0, count, (jbyte *)ids);
  if ((*env)->ExceptionCheck(env)) return NULL;
  (*env)->GetByteArrayRegion(env, style, 0, sizeof(embedding), (jbyte *)embedding);
  if ((*env)->ExceptionCheck(env)) return NULL;
  return copy_audio(env, cherry_kitten_pcm((CherrySpeech *)(intptr_t)handle,
      ids, count, embedding, sizeof(embedding)));
}

JNIEXPORT void JNICALL
Java_expo_modules_voiceinput_SpeechNative_close(JNIEnv *env, jclass clazz, jlong handle) {
  cherry_close_speech((CherrySpeech *)(intptr_t)handle);
}
