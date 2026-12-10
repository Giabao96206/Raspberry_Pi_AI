#!/usr/bin/env bash
# Reuse the local ASR environment; no system-wide pip installation.
set -euo pipefail
project_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
model_dir="$project_dir/data/models/silero-vad"
python_bin="${SHERPA_VAD_PYTHON:-${SHERPA_ONNX_PYTHON:-$project_dir/data/venv-sherpa/bin/python}}"
if [[ ! -x "$python_bin" ]]; then
    python3 -m venv "$project_dir/data/venv-sherpa"
    python_bin="$project_dir/data/venv-sherpa/bin/python"
fi
if ! "$python_bin" -c 'import numpy, sherpa_onnx' 2>/dev/null; then
    "$python_bin" -m pip install 'sherpa-onnx==2.0.1' numpy
fi
mkdir -p "$model_dir"
if [[ ! -s "$model_dir/silero_vad.onnx" ]]; then
    trap 'rm -f "$model_dir/silero_vad.onnx.tmp"' EXIT
    curl -fL --retry 2 --connect-timeout 15 \
      https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/silero_vad.onnx \
      -o "$model_dir/silero_vad.onnx.tmp"
    mv "$model_dir/silero_vad.onnx.tmp" "$model_dir/silero_vad.onnx"
fi
"$python_bin" "$project_dir/python/sherpa_vad_worker.py" --model "$model_dir/silero_vad.onnx" < /dev/null
