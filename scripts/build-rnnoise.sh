#!/usr/bin/env bash
# Build the small classic model locally; no sudo or global library installation.
set -euo pipefail
project_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
build_dir="$(mktemp -d)"
trap 'rm -rf -- "$build_dir"' EXIT
if [[ -n "${RNNOISE_SOURCE_DIR:-}" ]]; then
    cp -a -- "$RNNOISE_SOURCE_DIR/." "$build_dir/"
else
    git clone --depth 1 --branch v0.1 https://github.com/xiph/rnnoise.git "$build_dir/source"
    build_dir_source="$build_dir/source"
fi
cd "${build_dir_source:-$build_dir}"
# The v0.1 model is in the source tree and needs no separate download.
./autogen.sh
./configure --disable-shared --enable-static --disable-examples CFLAGS="-O3"
make -j2
mkdir -p "$project_dir/data/rnnoise"
cc -O3 -Wall -Wextra -I include "$project_dir/native/rnnoise/filter.c" \
    .libs/librnnoise.a -lm -o "$project_dir/data/rnnoise/whisplay-rnnoise.tmp"
strip "$project_dir/data/rnnoise/whisplay-rnnoise.tmp"
cp COPYING "$project_dir/data/rnnoise/COPYING"
mv "$project_dir/data/rnnoise/whisplay-rnnoise.tmp" "$project_dir/data/rnnoise/whisplay-rnnoise"
wc -c "$project_dir/data/rnnoise/whisplay-rnnoise"
printf 'RNNoise ready. Set AUDIO_DENOISE_ENABLED=true in .env and restart the chatbot.\n'
