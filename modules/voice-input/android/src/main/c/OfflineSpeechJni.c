#include <jni.h>
#include <stdlib.h>
#include "OfflineSpeech.h"

// JNI's modified UTF-8 would corrupt supplementary characters. Kotlin supplies UTF-8 bytes.
static char *copy_utf8(JNIEnv *env, jbyteArray bytes) {
  jsize len = (*env)->GetArrayLength(env, bytes);
  char *value = malloc((size_t)len + 1);
  if (!value) return NULL;
  (*env)->GetByteArrayRegion(env, bytes, 0, len, (jbyte *)value);
  if ((*env)->ExceptionCheck(env)) {
    free(value);
    return NULL;
  }
  value[len] = 0;
  return value;
}

static jbyteArray copy_audio(JNIEnv *env, const uint8_t *audio, size_t size) {
  if (!audio || !size || size > INT32_MAX) return NULL;
  jbyteArray bytes = (*env)->NewByteArray(env, (jsize)size);
  if (bytes) (*env)->SetByteArrayRegion(env, bytes, 0, (jsize)size, (const jbyte *)audio);
  return bytes;
}

JNIEXPORT jlong JNICALL
Java_expo_modules_voiceinput_SpeechNative_openChibi(
    JNIEnv *env, jclass clazz, jbyteArray voice, jbyteArray yomi, jbyteArray words) {
  char *model = copy_utf8(env, voice);
  char *frontend = model ? copy_utf8(env, yomi) : NULL;
  char *dictionary = frontend && words ? copy_utf8(env, words) : NULL;
  CherrySpeech *handle = frontend && (!words || dictionary)
      ? cherry_open_chibi(model, frontend, dictionary) : NULL;
  free(dictionary);
  free(frontend);
  free(model);
  return (jlong)(intptr_t)handle;
}

JNIEXPORT jlong JNICALL
Java_expo_modules_voiceinput_SpeechNative_openKitten(JNIEnv *env, jclass clazz, jbyteArray model) {
  char *path = copy_utf8(env, model);
  CherrySpeech *handle = path ? cherry_open_kitten(path) : NULL;
  free(path);
  return (jlong)(intptr_t)handle;
}

JNIEXPORT jbyteArray JNICALL
Java_expo_modules_voiceinput_SpeechNative_synthesizeChibi(
    JNIEnv *env, jclass clazz, jlong handle, jbyteArray text, jbyteArray voice) {
  char *input = copy_utf8(env, text);
  char *name = input ? copy_utf8(env, voice) : NULL;
  size_t size = 0;
  const uint8_t *audio = name
      ? cherry_chibi_wav((CherrySpeech *)(intptr_t)handle, input, name, &size) : NULL;
  free(name);
  free(input);
  return copy_audio(env, audio, size);
}

JNIEXPORT jbyteArray JNICALL
Java_expo_modules_voiceinput_SpeechNative_synthesizeKitten(
    JNIEnv *env, jclass clazz, jlong handle, jbyteArray tokens, jbyteArray style) {
  uint8_t ids[510], embedding[256 * sizeof(float)];
  jsize count = (*env)->GetArrayLength(env, tokens);
  if (count > sizeof(ids) || (*env)->GetArrayLength(env, style) != sizeof(embedding)) return NULL;
  (*env)->GetByteArrayRegion(env, tokens, 0, count, (jbyte *)ids);
  if ((*env)->ExceptionCheck(env)) return NULL;
  (*env)->GetByteArrayRegion(env, style, 0, sizeof(embedding), (jbyte *)embedding);
  if ((*env)->ExceptionCheck(env)) return NULL;
  size_t size = 0;
  const uint8_t *audio = cherry_kitten_pcm((CherrySpeech *)(intptr_t)handle,
      ids, count, embedding, sizeof(embedding), &size);
  return copy_audio(env, audio, size);
}

JNIEXPORT void JNICALL
Java_expo_modules_voiceinput_SpeechNative_close(JNIEnv *env, jclass clazz, jlong handle) {
  cherry_close_speech((CherrySpeech *)(intptr_t)handle);
}
