# Voice Input

Local Expo module for offline dictation capture, bounded audio-file decoding, strict system on-device file recognition, Mandarin, Japanese and English speech synthesis and model storage. `getVoiceInput()` returns null
on clients without this module. JavaScript owns permission prompts through the shared queue.

Both platforms produce mono 16 kHz PCM16 WAV in disposable private storage, with a native 30-second
limit and metering events. iOS uses AVAudioRecorder; Android streams AudioRecord buffers to disk.
Recording does not depend on the system speech recognition service. Completion includes a session
ID so late events cannot settle a newer recording. Cancel joins capture and deletes its file;
backgrounding and interruptions end capture. The caller deletes completed audio after inference.

`modelDirectory()` uses iOS Application Support with backup exclusion and Android noBackupFilesDir.
Downloaded models survive cache eviction and do not enter OS backups or the app's data backup.
SenseVoice recognition uses the pinned `@siteed/sherpa-onnx.rn` native dependency.

`openChibiSpeech(voicePath, yomiPath, wordsPath)` opens the Mandarin engine when the
dictionary path is null and the Japanese engine otherwise. `synthesizeChibiSpeech(text, voice)`
returns one WAV. `openKittenSpeech(modelPath)` uses the ONNX Runtime already packaged by
`@siteed/sherpa-onnx.rn` for English. Android registers English synthesis only when the
installed ABI has that library (arm64-v8a, armeabi-v7a or x86_64).
`synthesizeKittenSpeech(tokens, style)` accepts a padded
token array and 256 little-endian float32 values and returns mono 24 kHz PCM16. The backend
wraps this audio in a WAV header. Both platforms compile [SpeechSynthesis.cpp](./cpp/SpeechSynthesis.cpp)
and serialize access off the main thread. The backend drains pending synthesis before
`closeOfflineSpeech()` and releases the model lease last. These methods never request a
microphone or fetch files. Native failures carry fixed `ERR_SPEECH_*` codes. The app can
distinguish a missing runtime from an unreadable model or failed synthesis without logging
input text, file paths or engine error strings.

[buildMili.sh](./buildMili.sh) pins the [upstream C interface](https://github.com/kevinzhow/chibi_tts_flutter/tree/025bf301ebbef8c6393328d8d6e7eb2060763461/rust)
and provides the header and static library from the same revision. Xcode incorporates it into the
VoiceInput pod. CMake links it into the Android JNI library with 16 KB page alignment.
The app ships the engine and notices, with no Flutter runtime or bundled voice weights.
See [local build prerequisites](../../docs/guides/local-builds.md#prerequisites) and
[model ownership](../../docs/references/voice.md#downloaded-reading-voices).

`decodeAudioChunk(uri, startSeconds, durationSeconds)` reads a local audio file without microphone
permission or changes to the audio session. Windows are at most 30 seconds; each returns a temporary
mono PCM16 WAV, total duration and end offset. iOS uses AVAudioFile seeking and bounded buffers;
Android seeks MediaExtractor, decodes with MediaCodec, clips preroll by timestamps and downmixes
PCM buffers. Native sample rates are retained for the recognizer’s resampler. The JavaScript owner
serializes these calls and deletes every completed window. Partial native outputs are removed on
failure; the first window clears leftovers from an interrupted prior process. Supported codecs
follow the platform. Older native clients without this function report file transcription unavailable.

`systemTranscriptionStatus(language)` checks the selected language's offline capability.
`transcribeAudioChunk(id, uri, language)` consumes a decoded window; `cancelTranscription(id)`
cancels that request. iOS uses a file URL recognition request with an unconditional on-device flag,
after checking the same locale. Android requires API 33+, uses only `createOnDeviceSpeechRecognizer`,
checks the installed offline language and exact file intent, then streams PCM without the WAV header
through a bounded pipe. It rejects non-segmented or premature completion. Requests time out after
60 seconds; cancellation settles only after the Android writer has closed. The app's shared voice
runtime serializes these requests with dictation. Neither implementation selects a network service.
Android service compliance with file-source extras still requires device acceptance; the API may
ignore unsupported extras. JavaScript requests Speech access on iOS and the system API's required
microphone permission on Android before a file operation.

On Android, `beginPlayback(request: PlaybackRequest)` admits an opted-in reading to a media-playback foreground service, `requestPlaybackFocus(id)` grants/verifies OS audio focus before playback resume, `updatePlaybackState` publishes `MediaSession` controls (`play`, `pause`, custom `stop` for Android 13+, plus pre-API-33 notification actions) using brand notification icons and deep-link navigation, and `endPlayback(id)` resolves once the service slot and native ownership are released. On iOS, `SpeechPlaybackControls` dispatches updates on the main queue with single-owner clearing (`Self.activeOwner === self`), publishes generic privacy-safe `MPNowPlayingInfoCenter` metadata, and wires `MPRemoteCommandCenter` play, pause, toggle, and stop controls plus `AVAudioSession` interruption begin/end handling. Native control intents arrive through the single `playbackCommand` event (`pause` | `resume` | `stop` | `interrupt` | `resume-interruption`), while the backend voice runtime owns pause reason and user intent. Microphone capture keeps its independent background interruption rule.

Native changes require new development clients. Compilation and iOS/Android device acceptance have
not been run for this implementation; microphone interruptions and stop/cancel races need device
acceptance before release.
