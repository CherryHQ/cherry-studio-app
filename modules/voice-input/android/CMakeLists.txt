cmake_minimum_required(VERSION 3.22)
project(cherryspeech C CXX)

set(RUST_arm64-v8a aarch64-linux-android)
set(RUST_armeabi-v7a armv7-linux-androideabi)
set(RUST_x86_64 x86_64-linux-android)
set(RUST_x86 i686-linux-android)
set(RUST_TARGET "${RUST_${ANDROID_ABI}}")
if(NOT RUST_TARGET)
  message(FATAL_ERROR "Unsupported mili-tts architecture: ${ANDROID_ABI}")
endif()

set(MILI_BUILD "${CMAKE_CURRENT_SOURCE_DIR}/../buildMili.sh")
set(MILI_LIB "${CMAKE_CURRENT_BINARY_DIR}/libchibi_tts_ffi.a")
set(MILI_HEADER "${CMAKE_CURRENT_BINARY_DIR}/chibi_tts_ffi.h")
add_custom_command(OUTPUT "${MILI_LIB}" "${MILI_HEADER}"
  COMMAND sh "${MILI_BUILD}" "${RUST_TARGET}" "${MILI_LIB}"
  DEPENDS "${MILI_BUILD}" VERBATIM)
add_library(cherryspeech SHARED src/main/c/OfflineSpeechJni.c ../cpp/SpeechSynthesis.cpp "${MILI_HEADER}")
target_compile_features(cherryspeech PRIVATE cxx_std_17)
target_include_directories(cherryspeech PRIVATE ../cpp "${CMAKE_CURRENT_BINARY_DIR}"
  "${CMAKE_CURRENT_SOURCE_DIR}/../../../node_modules/@siteed/sherpa-onnx.rn/prebuilt/include/onnxruntime")
target_link_libraries(cherryspeech PRIVATE "${MILI_LIB}" android log dl m)
target_link_options(cherryspeech PRIVATE "-Wl,--exclude-libs,ALL" "-Wl,-z,max-page-size=16384")
