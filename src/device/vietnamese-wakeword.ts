import { denoiserBinary, waitForDenoisedMicrophone } from "./denoised-recording";
import { sherpaVadEnabled, startVadCapture, waitForVadMicrophone, VadCapture } from "./sherpa-vad";
import { EventEmitter } from "events";
import { ChildProcess, spawn } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
import { createSherpaOnnxRecognizer } from "../cloud-api/local/sherpa-onnx-asr";

let microphoneReleased: Promise<void> = Promise.resolve();
export const waitForWakeMicrophone = (): Promise<void> => microphoneReleased;

export const normalizeWakeText = (text: string): string =>
  text.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d").replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim();

export const matchesWakePhrase = (text: string, phrases: string[]): boolean => {
  const normalized = ` ${normalizeWakeText(text)} `;
  return phrases.some((phrase) => {
    const value = normalizeWakeText(phrase);
    return value.length > 0 && normalized.includes(` ${value} `);
  });
};

/** Idle-only microphone capture. All audio recognition stays on this device. */
export class VietnameseWakeWordListener extends EventEmitter {
  private capture: ChildProcess | null = null;
  private vadCapture: VadCapture | null = null;
  private enabled = false;
  private generation = 0;
  private busy = false;
  private retry: NodeJS.Timeout | null = null;
  private recognize: ReturnType<typeof createSherpaOnnxRecognizer> | null = null;
  private readonly phrases = (process.env.WAKE_WORD_VI_PHRASES || "alo vira,a lô vira,alo vi ra,a lô vi ra")
    .split(",").map((value) => value.trim()).filter(Boolean);

  setListening(enabled: boolean): void {
    if (this.enabled === enabled) return;
    this.enabled = enabled;
    this.generation++;
    if (this.retry) clearTimeout(this.retry);
    this.retry = null;
    if (!enabled) {
      if (this.vadCapture) {
        microphoneReleased = this.vadCapture.released;
        this.vadCapture.cancel();
      }
      const capture = this.capture;
      if (capture) {
        microphoneReleased = new Promise<void>((resolve) => {
          capture.once("close", resolve);
        });
        capture.kill("SIGTERM");
      }
      return;
    }
    if (!this.recognize) this.recognize = createSherpaOnnxRecognizer(process.env);
    if (sherpaVadEnabled()) void this.startFilteredCapture(this.generation);
    else this.startCapture();
  }

  private async startFilteredCapture(generation: number): Promise<void> {
    await waitForDenoisedMicrophone();
    await waitForVadMicrophone();
    if (!this.enabled || generation !== this.generation || this.vadCapture) return;
    try {
      const capture = startVadCapture({
        device: process.env.ALSA_INPUT_DEVICE || "default",
        denoiser: denoiserBinary(),
        onSpeech: pcm => {
          if (this.enabled && generation === this.generation && !this.busy) void this.checkAudio(pcm, generation);
        },
        onError: error => console.error(`[WakeWordVI] ${error.message}`),
      });
      this.vadCapture = capture;
      microphoneReleased = capture.released;
      capture.released.then(() => {
        if (this.vadCapture === capture) this.vadCapture = null;
        if (this.enabled) this.retry = setTimeout(() => void this.startFilteredCapture(this.generation), 1000);
      });
      console.log(`[WakeWordVI] RNNoise + Sherpa VAD listening for: ${this.phrases.join(", ")}`);
    } catch (error) {
      console.error(`[WakeWordVI] ${error}`);
      if (this.enabled && generation === this.generation) this.retry = setTimeout(() => void this.startFilteredCapture(generation), 5000);
    }
  }

  private startCapture(): void {
    if (!this.enabled || this.capture) return;
    const generation = this.generation;
    const capture = spawn("sox", ["-q", "-t", "alsa", process.env.ALSA_INPUT_DEVICE || "default",
      "-r", "16000", "-b", "16", "-e", "signed-integer", "-c", "1", "-t", "raw", "-"],
      { stdio: ["ignore", "pipe", "pipe"] });
    this.capture = capture;
    let pending = Buffer.alloc(0);
    let preRoll: Buffer[] = [];
    let speech: Buffer[] = [];
    let voiced = 0;
    let silence = 0;
    let noise = 0.003;
    let errors = "";
    capture.stdout?.on("data", (chunk: Buffer) => {
      if (!this.enabled || generation !== this.generation || this.busy) return;
      pending = Buffer.concat([pending, chunk]);
      // 100 ms frames, with 300 ms pre-roll so the first syllable is retained.
      while (pending.length >= 3200) {
        const frame = Buffer.from(pending.subarray(0, 3200));
        pending = pending.subarray(3200);
        let energy = 0;
        for (let i = 0; i < frame.length; i += 2) energy += (frame.readInt16LE(i) / 32768) ** 2;
        const rms = Math.sqrt(energy / 1600);
        const active = rms > Math.max(0.008, noise * 3);
        if (!speech.length) {
          if (!active) noise = noise * 0.98 + Math.min(rms, 0.03) * 0.02;
          preRoll.push(frame);
          if (preRoll.length > 3) preRoll.shift();
          if (!active) continue;
          speech = [...preRoll];
          preRoll = [];
        } else speech.push(frame);
        if (active) { voiced++; silence = 0; } else silence++;
        if (silence >= 6 || speech.length >= 50) {
          const audio = Buffer.concat(speech);
          const valid = voiced >= 3;
          speech = []; voiced = 0; silence = 0; preRoll = [];
          if (valid) {
            void this.checkAudio(audio, generation);
            pending = Buffer.alloc(0);
            break;
          }
        }
      }
    });
    capture.stderr?.on("data", (chunk: Buffer) => { errors = (errors + chunk.toString()).slice(-1000); });
    capture.on("error", (error) => console.error(`[WakeWordVI] Microphone: ${error.message}`));
    capture.on("close", () => {
      if (this.capture === capture) this.capture = null;
      if (this.enabled) {
        if (errors.trim()) console.warn(`[WakeWordVI] ${errors.trim()}`);
        this.retry = setTimeout(() => this.startCapture(), 1000);
      }
    });
    console.log(`[WakeWordVI] Listening locally for: ${this.phrases.join(", ")}`);
  }

  private async checkAudio(pcm: Buffer, generation: number): Promise<void> {
    this.busy = true;
    let directory: string | undefined;
    try {
      directory = fs.mkdtempSync(path.join(os.tmpdir(), "whisplay-wake-"));
      const wav = path.join(directory, "speech.wav");
      const header = Buffer.alloc(44);
      header.write("RIFF", 0); header.writeUInt32LE(36 + pcm.length, 4);
      header.write("WAVEfmt ", 8); header.writeUInt32LE(16, 16);
      header.writeUInt16LE(1, 20); header.writeUInt16LE(1, 22);
      header.writeUInt32LE(16000, 24); header.writeUInt32LE(32000, 28);
      header.writeUInt16LE(2, 32); header.writeUInt16LE(16, 34);
      header.write("data", 36); header.writeUInt32LE(pcm.length, 40);
      fs.writeFileSync(wav, Buffer.concat([header, pcm]));
      const text = await this.recognize!(wav);
      if (this.enabled && generation === this.generation && matchesWakePhrase(text, this.phrases)) {
        console.log(`[WakeWordVI] Wake phrase detected: ${text}`);
        this.emit("wake");
      }
    } catch (error) {
      console.error(`[WakeWordVI] ${error}`);
    } finally {
      if (directory) fs.rmSync(directory, { recursive: true, force: true });
      this.busy = false;
    }
  }
}
