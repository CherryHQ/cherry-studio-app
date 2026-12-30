// Shared by the VoiceInput pod and Android JNI. Only local, digest-checked models reach here.
#include "OfflineSpeech.h"
#include "chibi_tts_ffi.h"

#ifdef __ANDROID__
#include <dlfcn.h>
#define ORT_API_MANUAL_INIT
#endif
#include <onnxruntime_cxx_api.h>
#include <algorithm>
#include <array>
#include <cmath>
#include <cstring>
#include <memory>
#include <new>
#include <vector>

static constexpr CherrySpeechAudio invalidInput{nullptr, 0, "ERR_SPEECH_INPUT"};
static constexpr CherrySpeechAudio synthesisFailed{nullptr, 0, "ERR_SPEECH_SYNTHESIS"};

struct CherrySpeech {
  ChibiTtsHandle *chibi = nullptr;
  bool japanese = false;
  uint8_t *wav = nullptr;
  size_t wavSize = 0;
  std::unique_ptr<Ort::Session> kitten;
  std::vector<int16_t> pcm;

  ~CherrySpeech() {
    if (wav) chibi_tts_free_buffer(wav, wavSize);
    if (chibi) chibi_tts_destroy(chibi);
  }
};

void cherry_close_speech(CherrySpeech *engine) { delete engine; }

CherrySpeechOpen cherry_open_chibi(const char *voice, const char *yomi, const char *words) {
  std::unique_ptr<CherrySpeech> engine(new (std::nothrow) CherrySpeech());
  if (!engine) return {nullptr, "ERR_SPEECH_MEMORY"};
  engine->japanese = words != nullptr;
  engine->chibi = words ? chibi_tts_create(voice, yomi, words, nullptr)
                        : chibi_tts_create_mandarin(voice, yomi, nullptr);
  if (!engine->chibi) return {nullptr, "ERR_SPEECH_MODEL"};
  return {engine.release(), nullptr};
}

CherrySpeechAudio cherry_chibi_wav(CherrySpeech *engine, const char *text, const char *voice) {
  if (!engine || !engine->chibi) return synthesisFailed;
  if (engine->wav) chibi_tts_free_buffer(engine->wav, engine->wavSize);
  engine->wav = nullptr;
  engine->wavSize = 0;
  auto synthesize = engine->japanese ? chibi_tts_synthesize_wav : chibi_tts_synthesize_mandarin_wav;
  const auto status = synthesize(engine->chibi, text, voice, 1, 0, 0, &engine->wav, &engine->wavSize, nullptr);
  switch (status) {
    case CHIBI_TTS_OK:
      if (!engine->wav || !engine->wavSize) return synthesisFailed;
      return {engine->wav, engine->wavSize, nullptr};
    case CHIBI_TTS_ERR_INVALID_ARG:
      return invalidInput;
    case CHIBI_TTS_ERR_IO_OR_MODEL:
      return {nullptr, 0, "ERR_SPEECH_MODEL"};
    case CHIBI_TTS_ERR_PANIC:
      return {nullptr, 0, "ERR_SPEECH_PANIC"};
    default:
      return synthesisFailed;
  }
}

#ifdef __ANDROID__
// SenseVoice already packages this library. Load it on demand so its absence on an old
// ABI cannot break Chinese or Japanese. Keep it loaded for the lifetime of the ORT API.
static bool loadRuntime() {
  void *library = dlopen("libonnxruntime.so", RTLD_NOW | RTLD_LOCAL);
  if (!library) return false;
  auto getBase = reinterpret_cast<decltype(&OrtGetApiBase)>(dlsym(library, "OrtGetApiBase"));
  const OrtApi *api = getBase ? getBase()->GetApi(ORT_API_VERSION) : nullptr;
  if (!api) {
    dlclose(library);
    return false;
  }
  Ort::InitApi(api);
  return true;
}
#endif

CherrySpeechOpen cherry_open_kitten(const char *model) {
  try {
#ifdef __ANDROID__
    static const bool loaded = loadRuntime();
    if (!loaded) return {nullptr, "ERR_SPEECH_RUNTIME"};
#endif
    static Ort::Env env(ORT_LOGGING_LEVEL_WARNING, "CherrySpeech");
    Ort::SessionOptions options;
    options.SetIntraOpNumThreads(2);
    options.SetInterOpNumThreads(1);
    auto engine = std::make_unique<CherrySpeech>();
    engine->kitten = std::make_unique<Ort::Session>(env, model, options);
    return {engine.release(), nullptr};
  } catch (const Ort::Exception &error) {
    if (error.GetOrtErrorCode() == ORT_NOT_IMPLEMENTED) return {nullptr, "ERR_SPEECH_RUNTIME"};
    return {nullptr, "ERR_SPEECH_MODEL"};
  } catch (const std::bad_alloc &) {
    return {nullptr, "ERR_SPEECH_MEMORY"};
  } catch (...) {
    return {nullptr, "ERR_SPEECH_OPEN"};
  }
}

// Kitten TTS 2 Pico INT8, opset 17. Model outputs are mono float32 at 24 kHz and
// the int64 duration of each input token. Keep the initial pause only on the first chunk.
CherrySpeechAudio cherry_kitten_pcm(CherrySpeech *engine, const uint8_t *tokens, size_t count,
                                 const uint8_t *style, size_t styleSize) {
  if (!engine || !engine->kitten || !tokens || count < 4 || count > 510 ||
      !style || styleSize != 256 * sizeof(float)) return invalidInput;
  try {
    std::vector<int64_t> ids(tokens, tokens + count);
    std::array<float, 256> embedding;
    std::memcpy(embedding.data(), style, styleSize);
    float speed = 1;
    const int64_t sequence[] = {1, static_cast<int64_t>(count)};
    const int64_t voice[] = {1, 256};
    const int64_t scalar[] = {1};
    auto memory = Ort::MemoryInfo::CreateCpu(OrtArenaAllocator, OrtMemTypeDefault);
    Ort::Value inputs[] = {
        Ort::Value::CreateTensor<int64_t>(memory, ids.data(), count, sequence, 2),
        Ort::Value::CreateTensor<float>(memory, embedding.data(), embedding.size(), voice, 2),
        Ort::Value::CreateTensor<float>(memory, &speed, 1, scalar, 1)};
    const char *names[] = {"input_ids", "style", "speed"};
    const char *outputs[] = {"waveform", "durations"};
    auto result = engine->kitten->Run(Ort::RunOptions{nullptr}, names, inputs, 3, outputs, 2);
    size_t length = result[0].GetTensorTypeAndShapeInfo().GetElementCount();
    if (!length || result[1].GetTensorTypeAndShapeInfo().GetElementCount() != count) return synthesisFailed;
    const auto *samples = result[0].GetTensorData<float>();
    const auto *durations = result[1].GetTensorData<int64_t>();
    double frames = 0;
    for (size_t i = 0; i < count; ++i) frames += durations[i];
    if (frames > 0) {
      const auto perFrame = std::max(1.0, std::nearbyint(length / frames));
      const double lead = engine->pcm.empty() ? 0 : std::max(0.0, durations[0] - 1.0) * perFrame;
      const double tail = std::max(0.0, durations[count - 1] - 1.0) * perFrame;
      if (lead + tail + perFrame < length) {
        samples += static_cast<size_t>(lead);
        length -= static_cast<size_t>(lead + tail);
      }
    }
    const size_t fade = std::min<size_t>(120, length / 8);
    engine->pcm.resize(length);
    for (size_t i = 0; i < length; ++i) {
      if (!std::isfinite(samples[i])) return synthesisFailed;
      float sample = std::clamp(samples[i], -1.0f, 1.0f);
      const size_t edge = std::min(i, length - 1 - i);
      if (fade > 1 && edge < fade) sample *= static_cast<float>(edge) / (fade - 1);
      engine->pcm[i] = static_cast<int16_t>(std::lround(sample * 32767));
    }
    return {reinterpret_cast<const uint8_t *>(engine->pcm.data()), length * sizeof(int16_t), nullptr};
  } catch (const Ort::Exception &error) {
    return error.GetOrtErrorCode() == ORT_INVALID_ARGUMENT ? invalidInput : synthesisFailed;
  } catch (const std::bad_alloc &) {
    return {nullptr, 0, "ERR_SPEECH_MEMORY"};
  } catch (...) {
    return synthesisFailed;
  }
}
