#!/usr/bin/env python3
"""Persistent newline-JSON worker for fully local Vietnamese Sherpa-ONNX ASR."""

import argparse
import json
import os
import sys
import time
import wave

import numpy as np
import sherpa_onnx


def load_audio(file_path: str) -> tuple[int, np.ndarray]:
    with wave.open(file_path, "rb") as wav_file:
        channels = wav_file.getnchannels()
        sample_width = wav_file.getsampwidth()
        sample_rate = wav_file.getframerate()
        if channels != 1 or sample_width != 2:
            raise ValueError(
                f"Expected mono 16-bit WAV, got channels={channels}, "
                f"sample_width={sample_width}"
            )
        pcm = wav_file.readframes(wav_file.getnframes())
    samples = np.frombuffer(pcm, dtype=np.int16).astype(np.float32) / 32768.0
    return sample_rate, samples


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--model-dir", required=True)
    parser.add_argument("--threads", type=int, default=2)
    args = parser.parse_args()

    model_dir = os.path.abspath(args.model_dir)
    recognizer = sherpa_onnx.OfflineRecognizer.from_transducer(
        encoder=os.path.join(model_dir, "encoder.int8.onnx"),
        decoder=os.path.join(model_dir, "decoder.onnx"),
        joiner=os.path.join(model_dir, "joiner.int8.onnx"),
        tokens=os.path.join(model_dir, "tokens.txt"),
        num_threads=max(1, args.threads),
        sample_rate=16000,
        feature_dim=80,
        decoding_method="greedy_search",
        provider="cpu",
    )
    print(json.dumps({"event": "ready", "model_dir": model_dir}), flush=True)

    for raw_line in sys.stdin:
        request_id = None
        try:
            payload = json.loads(raw_line)
            request_id = payload.get("id")
            file_path = os.path.abspath(str(payload["path"]))
            started_at = time.monotonic()
            sample_rate, samples = load_audio(file_path)
            stream = recognizer.create_stream()
            stream.accept_waveform(sample_rate, samples)
            recognizer.decode_stream(stream)
            text = (stream.result.text or "").strip()
            print(
                json.dumps(
                    {
                        "id": request_id,
                        "text": text,
                        "elapsed_ms": round((time.monotonic() - started_at) * 1000),
                    },
                    ensure_ascii=False,
                ),
                flush=True,
            )
        except Exception as exc:
            print(
                json.dumps(
                    {"id": request_id, "error": str(exc)},
                    ensure_ascii=False,
                ),
                flush=True,
            )

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
