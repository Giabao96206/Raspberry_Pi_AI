/* Streaming adapter for RNNoise v0.1: native-endian signed PCM16 mono, 48 kHz. */
#include <math.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>
#include "rnnoise.h"

#define FRAME 480

int main(void) {
    DenoiseState *state = rnnoise_create();
    if (!state) return 1;
    int16_t pcm[FRAME];
    float samples[FRAME];
    size_t pending = 0;
    int failed = 0;
    /* One frame of algorithmic delay: discard initial output, flush at EOF. */
    for (;;) {
        size_t count = fread(pcm, sizeof(*pcm), FRAME, stdin);
        if (ferror(stdin)) { failed = 1; break; }
        for (size_t i = 0; i < FRAME; i++) samples[i] = i < count ? pcm[i] : 0;
        rnnoise_process_frame(state, samples, samples);
        for (size_t i = 0; i < FRAME; i++) {
            float value = fmaxf(-32768, fminf(32767, samples[i]));
            pcm[i] = (int16_t)lrintf(value);
        }
        if (pending && (fwrite(pcm, sizeof(*pcm), pending, stdout) != pending || fflush(stdout))) {
            failed = 1; break;
        }
        pending = count;
        if (!count) break;
    }
    rnnoise_destroy(state);
    return failed;
}
