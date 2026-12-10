import { playAudioData, stopPlaying } from "../device/audio";
import { TTSResult } from "../type";
import { purifyTextForTTS } from "../utils";
import { SpeechChunk, splitTTSChunks } from "./tts-chunks";

type TTSFunc = (text: string, signal?: AbortSignal) => Promise<TTSResult>;
type SentencesCallback = (sentences: string[]) => void;
type TextCallback = (text: string) => void;
type SentencePlayCallback = (payload: {
  charEnd: number;
  durationMs: number;
  sentenceIndex: number;
  sentence: string;
}) => void;

export class StreamResponser {
  private ttsFunc: TTSFunc;
  private sentencesCallback?: SentencesCallback;
  private textCallback?: TextCallback;
  private sentencePlayCallback?: SentencePlayCallback;
  private partialContent = "";
  private isPlaying = false;
  private playbackGeneration = 0;
  private playEndResolvers = new Set<() => void>();
  private synthesisController?: AbortController;

  constructor(
    ttsFunc: TTSFunc,
    sentencesCallback?: SentencesCallback,
    textCallback?: TextCallback,
    sentencePlayCallback?: SentencePlayCallback,
  ) {
    this.ttsFunc = async (text, signal) => {
      const started = Date.now();
      try {
        return await this.synthesizeWithRetry(ttsFunc, text, signal);
      } finally {
        console.log(`[TTS time] ${Date.now() - started}ms`);
      }
    };
    this.sentencesCallback = sentencesCallback;
    this.textCallback = textCallback;
    this.sentencePlayCallback = sentencePlayCallback;
  }

  private synthesizeWithRetry = async (
    ttsFunc: TTSFunc,
    text: string,
    signal?: AbortSignal,
  ): Promise<TTSResult> => {
    const maxEmptyRetries = Math.max(
      0,
      parseInt(process.env.TTS_EMPTY_RETRY_COUNT || "1", 10) || 0,
    );
    let lastResult: TTSResult = { duration: 0 };

    for (let attempt = 0; attempt <= maxEmptyRetries; attempt++) {
      if (signal?.aborted) return { duration: 0 };
      lastResult = await ttsFunc(text, signal);
      if (signal?.aborted) return { duration: 0 };
      if (this.hasPlayableAudio(lastResult)) {
        return lastResult;
      }
      if (attempt < maxEmptyRetries) {
        console.warn(
          `[TTS] Empty audio result, retrying (${attempt + 1}/${maxEmptyRetries})...`,
        );
        await new Promise((resolve) => setTimeout(resolve, 300));
      }
    }

    return lastResult;
  };

  private hasPlayableAudio(result: TTSResult): boolean {
    return !!(
      result &&
      result.duration > 0 &&
      (result.filePath || result.base64 || result.buffer)
    );
  }

  private finishPlayback(): void {
    this.isPlaying = false;
    for (const resolve of this.playEndResolvers) resolve();
    this.playEndResolvers.clear();
  }

  private playChunks = async (
    chunks: SpeechChunk[],
    generation: number,
    controller: AbortController,
  ): Promise<void> => {
    const active = () => generation === this.playbackGeneration && !controller.signal.aborted;
    // Catch every prefetched promise immediately, even if playback is interrupted.
    const prepare = async (chunk: SpeechChunk): Promise<TTSResult> => {
      if (!active()) return { duration: 0 };
      try {
        // HTTP TTS expands dates/currency/percent signs before removing symbols.
        const text = (process.env.TTS_SERVER || "").toLowerCase() === "http"
          ? chunk.text : purifyTextForTTS(chunk.text);
        return await this.ttsFunc(text, controller.signal);
      } catch (error) {
        if (active()) console.error("TTS synthesis error:", error);
        return { duration: 0 };
      }
    };
    try {
      console.log(`[TTS] Reply split into ${chunks.length} part(s); prefetching one part ahead.`);
      let next = prepare(chunks[0]);
      for (let index = 0; index < chunks.length; index++) {
        const playParams = await next;
        if (!active()) return;
        // Only one request ahead: synthesize the next part while this one plays.
        if (index + 1 < chunks.length) next = prepare(chunks[index + 1]);
        if (!this.hasPlayableAudio(playParams)) continue;
        this.sentencePlayCallback?.({
          charEnd: chunks[index].charEnd,
          durationMs: playParams.duration,
          sentenceIndex: index,
          sentence: chunks[index].text,
        });
        if (!active()) return;
        await playAudioData(playParams);
      }
    } catch (error) {
      console.error("Audio playback error:", error);
    } finally {
      if (generation === this.playbackGeneration) {
        controller.abort();
        this.synthesisController = undefined;
        this.finishPlayback();
      }
    }
  };

  partial = (text: string): void => {
    this.partialContent += text;

    // Keep the UI responsive while the LLM is streaming, but do not call TTS yet.
    if (this.sentencesCallback && this.partialContent) {
      this.partialContent = this.partialContent.replace(/\s*\n+\s*/g, " ");
      this.sentencesCallback([this.partialContent]);
    }
  };

  endPartial = (): void => {
    const displayText = this.partialContent.replace(/\s+/g, " ").trim();
    this.partialContent = "";
    this.textCallback?.(displayText);

    if (this.isPlaying) this.stop();
    if (!purifyTextForTTS(displayText)) {
      this.finishPlayback();
      return;
    }

    const generation = ++this.playbackGeneration;
    const configuredTarget = Number(process.env.TTS_CHUNK_TARGET_CHARS);
    const target = Number.isFinite(configuredTarget) && configuredTarget > 0 ? configuredTarget : 180;
    const chunks = splitTTSChunks(displayText, target);
    const controller = new AbortController();
    this.synthesisController = controller;
    this.isPlaying = true;
    void this.playChunks(chunks, generation, controller);
  };

  getPlayEndPromise = (): Promise<void> => {
    return new Promise((resolve) => {
      if (!this.isPlaying && !this.partialContent) {
        resolve();
        return;
      }
      this.playEndResolvers.add(resolve);
    });
  };

  stop = (): void => {
    this.playbackGeneration++;
    this.synthesisController?.abort();
    this.synthesisController = undefined;
    this.partialContent = "";
    this.finishPlayback();
    stopPlaying();
  };
}
