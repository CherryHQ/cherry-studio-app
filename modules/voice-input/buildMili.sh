#!/bin/sh
# Invoked only by the native build. Rust is linked statically, with no voice weights in the app.
set -eu

revision=025bf301ebbef8c6393328d8d6e7eb2060763461
digest=25f52d1d7e4fd95a0ae64eace92e909f8178d750c58f2a58e03256389e4cbe2d
target=$1
output=$2
cache="${XDG_CACHE_HOME:-$HOME/.cache}/cherry-studio-app/mili"
archive="$cache/$digest.tar.gz"
work="$(dirname "$output")/mili-$target"
mkdir -p "$cache" "$work"

# Use the installed mobile toolchain, without rustup installing the upstream desktop targets.
export PATH="${CARGO_HOME:-$HOME/.cargo}/bin:$PATH"
export RUSTUP_TOOLCHAIN="${RUSTUP_TOOLCHAIN:-stable}"
if ! command -v cargo >/dev/null 2>&1 ||
   ! libdir=$(rustc --print target-libdir --target "$target") || [ ! -d "$libdir" ]; then
  echo "Offline speech requires Rust and rustup target add $target --toolchain $RUSTUP_TOOLCHAIN" >&2
  exit 1
fi

verify_archive() {
  [ -f "$1" ] && [ "$(shasum -a 256 "$1" | cut -d ' ' -f 1)" = "$digest" ]
}

if ! verify_archive "$archive"; then
  tmp=$(mktemp "$cache/mili.XXXXXXXX")
  trap 'rm -f "$tmp"' EXIT
  curl -fsSL --proto '=https' --proto-redir '=https' --retry 2 --max-time 120 \
    "https://codeload.github.com/kevinzhow/chibi_tts_flutter/tar.gz/$revision" -o "$tmp"
  verify_archive "$tmp" || { echo "Invalid mili-tts engine archive" >&2; exit 1; }
  mv -f "$tmp" "$archive"
fi

source_dir="$work/chibi_tts_flutter-$revision"
tar -xzf "$archive" -C "$work"
# Build only the archive. CMake/Xcode owns the target linker, including Android page alignment.
cargo rustc --locked --lib --crate-type staticlib --release --target "$target" \
  --manifest-path "$source_dir/rust/Cargo.toml" --target-dir "$work/target"
cp "$work/target/$target/release/libchibi_tts_ffi.a" "$output"
cp "$source_dir/rust/include/chibi_tts_ffi.h" "$(dirname "$output")/"
