Pod::Spec.new do |s|
  s.name = 'VoiceInput'
  s.version = '1.0.0'
  s.summary = 'Voice input and speech playback for Cherry Studio'
  s.description = 'Audio capture, offline speech synthesis and private voice model storage.'
  s.author = 'Cherry Studio'
  s.homepage = 'https://github.com/CherryHQ/cherry-studio-app'
  s.platforms = { :ios => '17.0' }
  s.source = { git: '' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.dependency 'sherpa-onnx-rn'
  s.libraries = 'c++'
  s.frameworks = 'AVFoundation', 'MediaPlayer', 'Speech', 'UIKit'
  s.source_files = 'ios/*.swift', 'cpp/*.{h,cpp}'
  s.public_header_files = 'cpp/OfflineSpeech.h'
  s.resource_bundles = { 'OfflineSpeechLicenses' => ['licenses/*.txt'] }
  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'CLANG_CXX_LANGUAGE_STANDARD' => 'c++17',
    'HEADER_SEARCH_PATHS' => '$(inherited) "$(DERIVED_FILE_DIR)" "$(PODS_TARGET_SRCROOT)/../../node_modules/@siteed/sherpa-onnx.rn/prebuilt/include/onnxruntime"',
    'OTHER_LIBTOOLFLAGS' => '$(inherited) "$(DERIVED_FILE_DIR)/libchibi_tts_ffi.a"',
    'ENABLE_USER_SCRIPT_SANDBOXING' => 'NO',
  }
  s.script_phase = {
    :name => 'Prepare Mandarin and Japanese speech library',
    :execution_position => :before_compile,
    :input_files => ['$(PODS_TARGET_SRCROOT)/buildMili.sh'],
    :output_files => ['$(DERIVED_FILE_DIR)/libchibi_tts_ffi.a', '$(DERIVED_FILE_DIR)/chibi_tts_ffi.h'],
    :script => <<~SH,
      set -eu
      set --
      for arch in $ARCHS; do
        case "$PLATFORM_NAME-$arch" in
          iphoneos-arm64) target=aarch64-apple-ios ;;
          iphonesimulator-arm64) target=aarch64-apple-ios-sim ;;
          iphonesimulator-x86_64) target=x86_64-apple-ios ;;
          *) echo "Unsupported mili-tts platform: $PLATFORM_NAME-$arch" >&2; exit 1 ;;
        esac
        archive="$DERIVED_FILE_DIR/libmili-$arch.a"
        sh "$SCRIPT_INPUT_FILE_0" "$target" "$archive"
        set -- "$@" "$archive"
      done
      xcrun lipo -create "$@" -output "$SCRIPT_OUTPUT_FILE_0"
    SH
  }
end
