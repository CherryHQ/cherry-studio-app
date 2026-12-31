# Voice Input And Speech

> Status: system dictation, system speech, downloadable SenseVoice dictation and offline audio-file
> transcription, downloadable Mandarin, Japanese and English reading, and DeepSeek cloud voice are implemented in source.
> The offline native integration and current settings layout still need builds and iOS/Android
> device acceptance. Source implementation does not establish device behavior.

## Capabilities

| Capability | Default | Engine |
| --- | --- | --- |
| Dictation into the composer draft | Off until enabled | System speech recognition, downloaded SenseVoiceSmall, or opt-in DeepSeek ASR |
| Reading an assistant reply aloud | Enabled with system voice | System text-to-speech, downloaded mili-tts, chibi-tts or KittenTTS 2 Pico, or opt-in DeepSeek TTS |
| Transcribing an audio file into a text document | Explicit file action or Agent tool; SenseVoice by default | Downloaded SenseVoiceSmall, system on-device recognition, or opt-in DeepSeek ASR |

System and offline voice need no Cherry provider account. DeepSeek directly uses the current keys
and address in **Settings → Model providers → DeepSeek**. Users explicitly select it for each voice
capability in **Settings → Voice**. See [DeepSeek Services](./deepseek-services.md) for credentials,
uploads and limits.

System engines do not guarantee offline execution: the configured recognition service, installed
voices and language support determine whether the platform uses a network. The current adapters do
not enforce on-device recognition or filter voices by network requirements. SenseVoice runs locally
after download and never falls back to a system or cloud recognizer.

**Settings → Voice → Offline models** lists SenseVoiceSmall for recognition, individual Mandarin
voices and the Japanese and English reading packages. The storage breakdown links to Voice settings.
Changing an engine leaves the download controls in place. Downloading or deleting a model
keeps the saved engine and voice. Keyboard dictation remains independent of this module.

The local and remote chat composers share one primary action slot: voice input while the draft
and attachments are empty and dictation is enabled and available, send once there is
content, and stop while a reply streams. Dictation off or an unavailable system recognizer keeps
the send action. An offline engine waiting for a model keeps an actionable voice entry that explains
where to download it.

[ChatInputSurface](../../src/frontend/features/chat/components/ChatInput/ChatInputSurface/index.tsx)
keeps the editor mounted and opens a separate full-screen
[dictation overlay](../../src/frontend/features/chat/voice/DictationVoiceOverlay/index.tsx).
The overlay shows the draft transcript, elapsed time, cancel and finish controls. Finish is available
only while listening. During transcription the timer stops and the finish action shows progress.
Cancel discards the recording's contribution to the draft, including while a final result is
pending. Adding to a typed draft by voice goes through the keyboard's own voice input.
See [voice acceptance](../features/voice-and-background.md) for the controls and states.

Read Aloud is available in the toolbar of a settled assistant reply
with speakable text, showing preparing, active, and paused states, and turns into stop while that
reply is active. Chat uses the same final answer body as the message renderer, after removing
duplicate generated-image references, and uses sources recorded across the message and its
attached citation metadata to remove confirmed citation marks before sending `inputFormat: 'plainText'`.
The toolbar shows a cancellable progress indicator until native playback starts, then a stop button.
An app-wide floating reading capsule (`src/frontend/appShell/speechPlayback`) appears below the top
header bar whenever speech is active, displaying status, agent/conversation title, chunk progress,
pause/resume, stop, and a tap-to-return link when browsing away from the source conversation.
Without background-reading opt-in, switching, closing, or navigating away from the conversation
ends reading; once opted in under **Settings → Voice → Read aloud**, reading continues across
in-app navigation and when backgrounded or locked.

## Module Boundaries

`Backend.voice` (`VoiceModule` in `src/shared/contracts/voice/index.ts`) is the only surface callers use.
Callers start dictation, read text, transcribe managed audio files and observe activity; the runtime
resolves live voice engines from preferences. File transcription has an independent engine preference,
defaults to SenseVoice, and never falls back between engines. The cloud adapters resolve an explicit
Provider binding through the DeepSeek service connection owner; the module does not use `AiService`
or model catalogs.

`src/backend/services/voice` owns the implementation:

- The shared `VOICE_ENGINE_DEFINITIONS` catalog declares capabilities, provider setup,
  voice presets and downloadable model metadata. Engine IDs, voice preference keys
  and preset validation follow the catalog. The existing system and DeepSeek preference keys stay
  unchanged. System voice selections stay on the device and DeepSeek presets are portable.
- `engines.ts` checks that the backend binds each declared capability to an adapter. A registered
  adapter can still report that the device does not support it.
- `VoiceRuntime.ts` reads preferences for each operation. With no selection, dictation is off,
  speech uses the system engine and file transcription uses SenseVoice. Cloud engines always
  require an explicit selection. Dictation stops reading. A new reading replaces the current one
  and cannot start during dictation or file transcription. Replacement waits for
  the previous native operation to settle before configuring another audio use. Backgrounding aborts
  capture. Both iOS and Android users can opt into background reading via the dedicated `feature.voice.background_reading` preference under **Settings → Voice → Read aloud** (migrated once on upgrade from legacy `app.background_audio.consent` via `PreferenceSeeder` without runtime coupling to iOS silent audio keep-alive). The runtime is the single authority for playback phase, user intent, and interruption vs. user pause reason across the native media card and speech engines, awaiting full native slot release before admitting a replacement reading.
  File transcription follows its caller’s cancellation signal so Agent work can
  use the existing turn execution lease. Host disposal aborts every activity. A permission dialog opened through the system prompt queue does not count as leaving
  the app, even when Android reports `background` behind it. Disposal waits for pending work.
- `src/shared/utils/speechText.ts` converts Markdown to speech-ready prose for chat and
  `VoiceRuntime`. It skips code blocks, images, HTTP(S) auto-links and bare addresses,
  and paired display or explicit TeX formulas. Inline code, link labels, escaped citation
  examples and single-dollar amounts stay readable. Chat sends the result with
  `inputFormat: 'plainText'`; other callers can pass Markdown by default.
- The backend's `speechText.ts` splits prose into utterances within each engine's UTF-16 input
  limits, preferring sentence boundaries and keeping surrogate pairs together. The runtime
  publishes the caller key and `preparing` phase on claim, then publishes `playing` once
  the engine reports the first native playback start.
- `systemDictation.ts` owns `expo-speech-recognition`, permissions, native listeners and cleanup.
  `systemSpeech.ts` owns `expo-speech`, installed voice selection, sentence-level pause/resume, and speech cancellation.
  `audioSession.ts` configures the shared audio session through `expo-audio` so reading aloud plays
  with the iOS ring switch silenced. Token-owned capture suspends the silent background loop until
  cleanup; speech owns its audio profile while the loop covers utterance gaps. Only the backend iOS execution source can
  start that loop after consent, only as fallback when official continued processing is unavailable.
  Actual background reading does not require a silent loop while official processing protects tasks.
  On Android, an opted-in user-started reading requests a dedicated media-playback foreground service before audio
  starts, renders the brand notification icon (`notification_icon` with `#C74444` accent), silent notification channel, and vector play/pause/stop actions,
  publishes a `MediaSession` with play/pause and Android 13+ custom stop controls, keeps foreground service promotion across pause/resume while releasing wake locks when paused,
  coordinates transient and permanent audio-focus transitions, and deep-links back to the active conversation using privacy-safe generic labels (never exposing conversation titles or message text).
  On iOS, opted-in reading publishes privacy-safe `MPNowPlayingInfoCenter` metadata on the main queue with single-owner clearing, and wires `MPRemoteCommandCenter` play, pause, toggle, and stop controls along with `AVAudioSession` interruption begin/end handling.
- `recordedDictation.ts` owns WAV recording and cleanup for SenseVoice and DeepSeek.
  `senseVoiceRecognition.ts` shares lazy
  native inference and model-use leases with `senseVoiceTranscription.ts`, which decodes and
  recognizes bounded file windows. `transcribeAudioFile.ts` validates managed sources and publishes
  the generated text through the existing file commit boundary.
- `voiceModel.ts` handles verified transfers, leases and removal. Settings renders
  `modelPackages` for recognition and reading. Each row checks its own package, independently
  of the selected voice. Language packs report the number of voices they contain.
  `speechModels.ts` serializes changes to shared Mandarin files.
  `offlineSpeech.ts` holds one lease across preparation, synthesis and playback.
  `chibiSpeech.ts` binds the Mandarin and Japanese frontend. `kittenSpeech.ts` prepares
  English pronunciations, tokens and the selected style.
- `deepseekRecognition.ts` consumes recorded/decoded WAV windows through ASR.
  `deepseekSpeech.ts` synthesizes up to 140 UTF-16 units for the first utterance and 400 for
  subsequent utterances. Cloud and downloaded voices use `waveSpeech.ts` for playback with one pending WAV. On
  interruption or failure it calls `player.release()` for the current player before deleting the
  temporary WAV. On Android, Expo Audio dispatches native player release asynchronously to the main
  thread. After deleting the WAV, `waveSpeech.ts` cancels and awaits the pending synthesis, then
  releases the audio session. The runtime then ends the Android playback service if it was admitted.
  Missing cloud configuration reports `needs-service` and links to the DeepSeek model Provider's
  settings. Voice engine and voice selection stay in Settings → Voice. See
  [DeepSeek Services](./deepseek-services.md) for batch recognition and settled-answer boundaries.
- [`voice/index.ts`](../../src/backend/services/voice/index.ts) registers each engine once with
  its adapters and any model owner. The runtime looks up a capability on that engine. The same
  bindings supply the settings downloads and disposal list. Mini App consent shows the selected
  engine's localized label and binds the request to that engine. The Agent describes cloud
  transcription using the registered provider name.
  To add an offline reading engine, declare its catalog entry and bind its pinned assets and
  adapter in [`speechModels.ts`](../../src/backend/services/voice/speechModels.ts).
  Supply localized labels for new copy. Only new inference formats need additional native support.
  Every synthesized WAV uses the same `speech-playback-<uuid>.wav` cache convention.

The frontend uses `useBackendModule('voice')`. Chat owns the dictation and read-aloud hooks in
`src/frontend/features/chat/voice`; settings owns `src/frontend/features/settings/voice`.

Dictation owns only the text it appended to the draft. The composer announces explicit edits and
accepted sends before changing the draft, so clearing it or returning to an earlier recognition
result also cancels the session and hands the draft back. Only finishing keeps the dictated text.
Cancelling, navigating away, backgrounding and failure release the session and restore the earlier
draft unless the user has taken it over; failures other than caller cancellation are reported.

## System Engines

**System dictation** uses Apple's Speech framework on iOS and Android's `SpeechRecognizer`. It runs
in continuous mode with live partial results; each final utterance is appended with
`appendUtterance`, which adds no spaces between Chinese or Japanese utterances. On Android the
engine checks `isRecognitionAvailable()` and uses the configured default `RecognitionService`,
including vendor implementations. It does not select a Google package or use a vendor allowlist.
An installed Android service without a selected default reports `needs-setup`, not unsupported.
The enabled composer action remains available to explain the missing system setup before requesting
microphone access. Android voice settings offer a guidance entry when system input is selected.
Both use a short, device-independent instruction, then open system settings only on the user's
action. The app never selects a service or writes Android's default-service setting.

Settings navigation lets the device resolve the public voice-input settings action, falling back
to default-app settings and then system settings when that action is unavailable. Xiaomi devices
open system settings directly: HyperOS 4 / Android 17 on the tested M610BB
resolves voice-input settings to the default digital assistant screen, which offers no recognition
service selector. The app does not guess OEM-private component names or treat opening a settings
activity as proof that a service can be selected. Some devices do not expose a service selector;
guidance includes a settings search term. Keyboard dictation remains an independent alternative.
Returning from settings refreshes engine status through the shared query focus bridge. Other
manufacturers and system versions still require device acceptance.

The config plugin declares the generic `android.speech.RecognitionService` query for package
visibility. Recognition quality and support for languages, partial results and continuous mode
depend on the device service.

**System speech** reads through the platform engine, split to its input limit. Before speaking, it
resolves an installed voice for the app language: the default prefers an exact locale match, then
another voice in that language. A saved selection must still be installed and match the app
language; otherwise reading reports an invalid voice so the user can select another. Passing the
resolved ID also avoids `expo-speech` 58's Android language-tag parsing fallback to the device
language. A speech error fails reading, whereas an unexpected system stop (such as an audio interruption)
pauses reading via the runtime interruption handler so playback can resume when the interruption
ends. Cancellation also settles when native stop completes, even if no utterance callback arrives.

System, Mandarin, Japanese, English and DeepSeek speech engines each keep their own voice selection.
System voices are filtered by the app language and deduplicated by their native selection ID.
Different IDs with the same display name remain selectable with language/ID details. The voice
list refreshes when the app language changes and when returning to voice settings.

System speech uses the resolved app language. Dictation uses `feature.voice.dictation_language`,
which follows the app language when null. Engine choices, the system voice and all downloaded
voice selections are device-local preferences. Support and installed voices differ per device, so a restored backup
keeps the target device’s values.

## Downloaded Reading Voices

System reading stays the default. Download a voice or language pack explicitly under
**Settings → Voice → Offline models**, then select its engine and voice under **Read aloud**.
The selected engine handles the whole message regardless of the interface language.
Previews use the voice’s language without changing the saved choice. Settings validates preset
IDs against the selected engine before saving. The device supplies system voice IDs.
Missing packages report `model-not-downloaded`. Download, verification, storage and native load
failures keep their own error codes in the picker and on subsequent playback attempts. No text
is sent to another engine. Older clients without the native methods report `unsupported`.

### Mandarin

mili-tts offers Suqing (苏晴), Linxi (林溪) and Luchuan (陆川). Suqing is the initial choice
for `feature.voice.mili_voice`. If a saved voice is missing, other installed voices can still
be previewed.

[`speechAssets.ts`](../../src/backend/services/voice/speechAssets.ts) pins the [Q8_0 weights](https://huggingface.co/kevinzhow/mili-tts/tree/5e3e9c79d4d21f04d1265e3c804919a327c05246)
by revision, size and SHA-256. The first voice needs about 8.1 MB including the 3.0 MB
`mili-yomi-zh` pronunciation and phrasing model. Later voices need about 5.1 MB each.
All three together use about 18.2 MB. The storage breakdown counts physical files.
Removing the last voice also removes the shared model.

### Japanese

One 12.0 MB download contains [chibi-tts INT8](https://huggingface.co/simulacra-inc/chibi-tts/tree/f1d97065f3bd87586e2af41aef24e9acc8569c95),
[chibi-yomi INT4 and its dictionary](https://huggingface.co/simulacra-inc/chibi-yomi/tree/d76d99c3c193db5bdd3086cb1723e80fb70749fd).
Yamato (initial) and Mio share this package. `feature.voice.chibi_voice` selects the speaker.

### English

One 13.5 MB download contains the [KittenTTS 2 Pico](https://huggingface.co/KittenML/kitten-tts-2-pico/tree/a5632deac7d92f6178db814d933eba746a97f2dc)
US English INT8 model, four voice embeddings, vocabulary and pronunciation dictionary.
`feature.voice.kitten_voice` selects Eleanor (initial), Edith, Otis or Frank.
The English adapter expands signed numbers and uses the packaged US dictionary. It spells out
unknown words and short initialisms. This compact path omits the optional neural pronunciation
model. Names, words with several readings and mixed-language text may sound different from
the full upstream pipeline. Text outside the supported alphabet may be skipped.
Repeated previews reuse the parsed dictionary and voice matrices for up to a minute after
the last preparation. Removing or replacing the package and disposing the voice service clear them.

### Download sources and playback

Only a download resolves the [shared network region](../../src/backend/services/region/README.md).
GLOBAL uses Hugging Face. CN and unknown regions use these orders on transfer errors.

| Language | First source | Second source | Final source |
| --- | --- | --- | --- |
| Mandarin and Japanese | [HF-Mirror](https://hf-mirror.com/) | [Sufy](https://hf-cdn.sufy.com/) | Hugging Face |
| English | [ModelScope](https://www.modelscope.cn/models/KittenML/kitten-tts-2-pico) | HF-Mirror | Hugging Face |

ModelScope has its own pinned revision. The same sizes and SHA-256 digests apply to all
sources. The Japanese dictionary uses Sufy’s raw file endpoint. Mirrors can redirect to
upstream infrastructure depending on the network. A failed mirror is skipped for the rest of
that download. Only the unfinished file is retried. Cancellation, checksum failures,
oversized responses and insufficient storage stop the transfer. Checking installed voices,
playing them and removing them require no network lookup. Each language has a separate
versioned directory under the native voice model root, outside cache and backups.
After cancellation or failure, the model row offers deletion for files owned by that package.
Completed files can be reused on retry. Shared Mandarin pronunciation data alone does not
enable deletion on an uninstalled voice. A native model load failure disables the affected
package until retry or removal. Retry verifies the installed files locally before the next
playback attempt opens the model. A missing runtime leaves the files intact.

The [native bridge](../../modules/voice-input/README.md) supplies 24 kHz audio for WAV playback.
Mandarin and Japanese split on sentence boundaries where possible, limiting each request to
60 UTF-16 units. English splits after phoneme expansion, before selecting the voice embedding
for each chunk. On stop, playback releases immediately. In-flight synthesis runs to completion
and its result is discarded before the engine closes and the model lease is released.

### Comparing Mandarin voices

[Upstream benchmarks](https://github.com/kevinzhow/mili-tts#benchmarks) report a 1.49–1.70%
character error rate on 2,020 ordinary Mandarin sentences re-transcribed by Paraformer.
This measures intelligibility through a recognizer. Naturalness and mobile performance
still need a matched comparison. SenseVoiceSmall transcribes audio and cannot read this text.

For each device, record the OS, installed system voice and network requirement. Use the same
Chinese app locale, 1× speed, volume and text for the system voice and each downloaded voice.
Compare ordinary dialogue, polyphones (银行行长), dates and prices (12 月 30 日，¥19.90),
English names (Cherry Studio, Codex), and a multi-paragraph reply. Score pronunciation,
pauses and listening comfort separately. Record cold and warm time to first audio, peak
memory, gaps, incomplete readings, retries and stop latency. Repeat offline and record
unavailable voices explicitly. Keep system speech as the default across languages.

## Downloaded Offline Dictation

SenseVoiceSmall INT8 supports iOS and Android through `@siteed/sherpa-onnx.rn` 1.3.1 (sherpa-onnx
1.13.0). The dependency is loaded only when offline dictation starts. Missing native modules report
unsupported while system voice remains available. The Expo packaging plugin uses this app's SDK 58
config-plugin version; its installation script downloads prebuilt libraries rather than compiling.

**Settings → Voice → Offline models** always shows SenseVoiceSmall for dictation and transcription.
The Voice Models row in local storage opens the same settings page. Changing an engine leaves the
files intact. Downloading a model leaves the selected engines intact. The model row shows progress,
availability and retry actions. A partial or corrupt download can be deleted after an app restart.
The model owner records file presence before reading checksums so even an unreadable installation
can be removed. The `senseVoiceAssets.ts` manifest pins byte-identical ModelScope and Hugging Face revisions, exact sizes and SHA-256 values for
`model.int8.onnx` and `tokens.txt`, totaling 239,549,735 bytes (about 240 MB). The model source is
[pengzhendong/sherpa-onnx-sense-voice-zh-en-ja-ko-yue](https://www.modelscope.cn/models/pengzhendong/sherpa-onnx-sense-voice-zh-en-ja-ko-yue);
the overseas mirror is
[csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17](https://huggingface.co/csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17).
The shared network region (`CN` or `GLOBAL`) selects ModelScope in CN and Hugging Face elsewhere.
When detection is unavailable, the download client retains its ModelScope preference without
asserting a region. Existing verified files remain usable in either region. The upstream model and
its licensing information are
[FunAudioLLM/SenseVoiceSmall](https://huggingface.co/FunAudioLLM/SenseVoiceSmall).
Model weights are not bundled in the app or copied from DSH Go source.

The shared [file downloader](../../src/backend/services/download/README.md) owns native transfer,
progress, byte limits, cancellation, temporary-file cleanup and checksum verification. Settings
observes the backend-owned operation; leaving settings does not cancel it. Retry reuses complete
verified assets and restarts an interrupted file. Model storage survives cache eviction and is
excluded from OS backup. A new app generation verifies cached bytes before use. Deletion is blocked
while recognition holds a model lease; disposal cancels downloads and joins active native work.
Cancellation also releases a pending region lookup wait without cancelling the shared lookup.

[`modules/voice-input`](../../modules/voice-input/README.md) records 16 kHz mono PCM16 WAV, with a
native 30-second limit. Stop or the limit transitions the composer to transcription. SenseVoice
automatically detects Mandarin, Cantonese, English, Japanese or Korean; the system recognizer's
language preference does not restrict it. The first version transcribes whole utterances and does
not need a separate VAD model. It does not stream partial text. Audio is processed locally, deleted
after completion/cancellation, and never sent to a provider. Native inference cannot be interrupted
mid-decode: cancellation discards its result and joins it before releasing the recognizer/model.

## Audio File Transcription

The audio file menu in the library starts transcription, shows progress, and offers cancellation.
Closing its panel or unmounting the library cancels its operation. Keep the app foregrounded until
it finishes. Success creates a separate `.txt` file beside the recording and opens through the
existing text viewer; the source audio is unchanged. Missing models link to voice settings rather
than starting a download automatically. Dictation does not need to be enabled for file transcription.

Audio attachments enter local Agent turns as metadata and managed file references, never raw audio
bytes. The built-in `transcribe_audio` tool is offered only with tool calling, a ready selected
transcription engine and a native decoder. It accepts an attached file ID or a relative workspace path, uses the same voice
module as the UI, and creates a text artifact in the captured workspace (library root otherwise).
The Host grants that artifact for subsequent `read_file` calls. Like `write_file`, this local
document-producing tool is auto-approved.
Models without the tool receive an explanation of how to transcribe from the file menu.

Chat audio attachments use a waveform icon and format label, with the existing remove and
system-open actions. The local composer explains engine availability and links to voice settings
when the selected engine needs configuration. A ready engine still requires a chat model that can call tools;
sending an attachment does not itself run transcription before the Agent receives the turn.
`VoiceActivity` publishes the active file, optional caller key, and completed/total audio seconds.
Chat attachment tiles observe their own file and tool rows observe their own call, so a cancelled
or completed operation cannot show progress on an unrelated message. The tool receipt presents
the saved filename or localized failure; its managed TXT artifact uses the normal file card.
Common audio extensions are inferred only at import when no specific media type is available.

Sources are limited to 100 MiB and two hours. `VoiceInput.decodeAudioChunk` reads at most 30 seconds
into a temporary mono PCM16 WAV, using AVAudioFile on iOS and MediaExtractor/MediaCodec on Android.
Supported containers and codecs depend on the platform; WAV, MP3 and M4A are intended common inputs.
The recognizer consumes one window at a time and releases each temporary file before decoding the
next. Cancellation waits for the active decode/inference to settle, discards the result and releases
native resources (and the SenseVoice model lease). Partial transcripts are not published. A source removed or changed during
recognition fails before publication; destination liveness is checked by file storage.

The **Audio file transcription** section in Voice settings owns a separate engine and recording
language. Engine choice is device-local and defaults to SenseVoice; system language follows the app
unless selected explicitly. It does not change dictation or reading settings. Both engines use the
same chunk loop, file limits, progress, cancellation and managed artifact publication.

The system engine uses `VoiceInput.systemTranscriptionStatus`, `transcribeAudioChunk` and
`cancelTranscription`. iOS checks `SFSpeechRecognizer` for the selected locale and always sets
`requiresOnDeviceRecognition` on `SFSpeechURLRecognitionRequest`; it requests Speech authorization,
not microphone access. Android requires API 33+, an on-device recognition service and the exact
language in `installedOnDeviceLanguages`. It checks recognition support for the file request and
streams the decoder's mono PCM16 payload through `EXTRA_AUDIO_SOURCE`, with the actual sample rate.
Only segmented completion after the complete input is accepted. Android's system API requires
`RECORD_AUDIO` permission even for supplied audio; the app does not start its capture module.
A missing language pack or uncheckable service fails without online or SenseVoice fallback.
Each system window has a 60-second deadline; cancellation closes native work before cleanup.

Android services own file-source support: the platform may ignore unsupported input extras and
open its microphone. Capability checks and rejection of non-segmented results cannot prove vendor
behavior. Device acceptance must establish supplied-file use, offline operation, denied permissions,
unsupported languages, cancellation and repeated windows on each supported service. See the
[Android file-source contract](https://developer.android.com/reference/android/speech/RecognizerIntent#EXTRA_AUDIO_SOURCE)
and [Apple on-device request contract](https://developer.apple.com/documentation/speech/sfspeechrecognitionrequest/requiresondevicerecognition).

SenseVoice detects its supported languages automatically. This implementation produces plain text,
without speaker identification or word timestamps. Fixed window boundaries may affect words at a
boundary. A new native client is required; older clients report transcription as unavailable.

## Native Configuration And Acceptance

`expo-speech-recognition` adds the speech recognition purpose string, `RECORD_AUDIO`, and package
visibility for recognition services. `expo-audio` remains for audio-session control, with its own background-service plugin disabled. The Android voice module declares its dedicated playback service. Camera and image-picker share the microphone purpose string,
  because Expo composes these plugins into one native configuration. These native modules require
iOS and Android development clients that contain them; a JavaScript update cannot add the modules.

Existing focused suites cover engine choice, the single-activity rule, backgrounding and disposal,
Markdown to prose, utterance limits, Chinese/Japanese utterance joining, Android recognizer
detection, permission handling, system voice selection, composer cancellation and native plugin
configuration. They use native fakes and do not establish device behavior.

Device acceptance remains necessary on iOS and on Android with Google and vendor recognition
services:

- System dictation permission grant and denial, live text, Chinese and English, finish, cancel and
  backgrounding.
- Composer send fallback with dictation off or no available system recognition service.
- System voice deduplication, same-name voice labels and language changes.
- Reading long replies, reading in silent mode, interruption and leaving the conversation.

- Audio-file WAV/MP3/M4A decoding on both platforms, stereo input, long recordings across window
  boundaries, silence, corrupt files, cancellation during inference, model deletion while busy,
  source deletion, and generated transcript opening.
- Audio attachment → `transcribe_audio` → `read_file` with a text-only model, denied file access,
  missing model, and unavailable native decoder.
