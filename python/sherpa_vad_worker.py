#!/usr/bin/env python3
"""PCM16 mono 16 kHz stdin -> newline JSON speech segments (base64 PCM).

Uses Sherpa-ONNX Silero VAD; stdout is reserved for the protocol.
"""
import argparse
import base64
import json
import sys

import numpy as np
import sherpa_onnx


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--model', required=True)
    parser.add_argument('--threshold', type=float, default=0.5)
    parser.add_argument('--silence', type=float, default=0.7)
    parser.add_argument('--min-speech', type=float, default=0.25)
    parser.add_argument('--max-speech', type=float, default=12)
    args = parser.parse_args()
    config = sherpa_onnx.VadModelConfig()
    config.sample_rate = 16000
    config.num_threads = 1
    config.provider = 'cpu'
    config.silero_vad.model = args.model
    config.silero_vad.threshold = args.threshold
    config.silero_vad.min_silence_duration = args.silence
    config.silero_vad.min_speech_duration = args.min_speech
    config.silero_vad.max_speech_duration = args.max_speech
    vad = sherpa_onnx.VoiceActivityDetector(config, buffer_size_in_seconds=30)
    # Sherpa 2.x wheels expose the original single-stream API; newer builds
    # also offer explicit per-stream state. Support both without changing audio.
    stream = vad.create_stream() if hasattr(vad, 'create_stream') else None

    def emit_segments():
        while not (vad.empty(stream) if stream is not None else vad.empty()):
            segment = vad.front_of(stream) if stream is not None else vad.front
            samples = np.asarray(segment.samples, dtype=np.float32)
            pcm = np.clip(samples * 32768, -32768, 32767).astype('<i2').tobytes()
            print(json.dumps({'event': 'speech', 'pcm': base64.b64encode(pcm).decode('ascii')}), flush=True)
            if stream is not None:
                vad.pop(stream)
            else:
                vad.pop()

    print(json.dumps({'event': 'ready'}), flush=True)
    while True:
        data = sys.stdin.buffer.read(1024)  # 512 samples / 32 ms
        if not data:
            break
        if len(data) % 2:
            raise ValueError('Truncated PCM16 sample')
        samples = np.frombuffer(data, dtype='<i2').astype(np.float32) / 32768
        if stream is not None:
            stream.accept_waveform(16000, samples)
        else:
            vad.accept_waveform(samples)
        emit_segments()
    if stream is not None:
        vad.flush(stream)
    else:
        vad.flush()
    emit_segments()


if __name__ == '__main__':
    main()
