import { ChildProcess, spawn } from "child_process";
import { accessSync, constants } from "fs";
import { resolve } from "path";

interface RecordingOptions {
  device: string;
  format: "wav" | "mp3";
  output: string;
  duration?: number;
  voiceLevel?: number;
}
interface Recording {
  result: Promise<string>;
  stop: () => void;
  cancel: () => void;
}
const active = new Set<Recording>();
let warned = false;
let microphoneReleased: Promise<void> = Promise.resolve();
export const waitForDenoisedMicrophone = (): Promise<void> => microphoneReleased;

export function denoiserBinary(): string | undefined {
  if (process.env.AUDIO_DENOISE_ENABLED !== "true") return;
  const binary = process.env.RNNOISE_BINARY || resolve(__dirname, "../../data/rnnoise/whisplay-rnnoise");
  try { accessSync(binary, constants.X_OK); return binary; }
  catch {
    if (!warned) console.warn("[RNNoise] Binary unavailable; using original microphone path. Run bash scripts/build-rnnoise.sh");
    warned = true;
  }
}

export function cancelDenoisedRecordings(): boolean {
  const hadActive = active.size > 0;
  for (const recording of active) recording.cancel();
  return hadActive;
}

/** Capture -> RNNoise (48 kHz) -> SoX (16 kHz, optional speech segmentation). */
export function startDenoisedRecording(binary: string, options: RecordingOptions): Recording {
  const children: ChildProcess[] = [];
  let durationTimer: NodeJS.Timeout | undefined;
  let drainTimer: NodeJS.Timeout | undefined;
  let finished = false;
  let stopping = false;
  let settle: (error?: Error) => void = () => {};
  const capture = spawn("sox", ["-q", "-t", "alsa", options.device,
    "-t", "raw", "-r", "48000", "-c", "1", "-b", "16", "-e", "signed-integer", "-"],
    { stdio: ["ignore", "pipe", "pipe"] });
  microphoneReleased = new Promise<void>(resolveReleased => capture.once("close", resolveReleased));
  const filter = spawn(binary, [], { stdio: ["pipe", "pipe", "pipe"] });
  const args = ["-q", "-t", "raw", "-r", "48000", "-c", "1", "-b", "16",
    "-e", "signed-integer", "-", "-t", options.format, "-r", "16000", options.output];
  if (options.voiceLevel !== undefined) args.push("silence", "1", "0.1", `${options.voiceLevel}%`,
    "1", "0.7", `${options.voiceLevel}%`);
  const encoder = spawn("sox", args, { stdio: ["pipe", "ignore", "pipe"] });
  children.push(capture, filter, encoder);
  const result = new Promise<string>((resolveResult, reject) => {
    settle = (error) => {
      if (finished) return;
      finished = true;
      clearTimeout(durationTimer); clearTimeout(drainTimer);
      active.delete(recording);
      for (const child of children) {
        if (child.exitCode === null && child.signalCode === null) {
          child.kill("SIGTERM");
          const force = setTimeout(() => child.kill("SIGKILL"), 1000);
          force.unref();
          child.once("close", () => clearTimeout(force));
        }
      }
      if (error) reject(error); else resolveResult(options.output);
    };
  });
  const recording: Recording = {
    result,
    stop: () => {
      if (finished || stopping) return;
      stopping = true;
      capture.kill("SIGINT"); // Close microphone, let downstream drain and finalize WAV/MP3.
      drainTimer = setTimeout(() => settle(new Error("RNNoise recording failed to drain")), 3000);
    },
    cancel: () => settle(new Error("Recording cancelled")),
  };
  active.add(recording);
  for (const child of children) {
    let stderr = "";
    child.stderr?.on("data", chunk => { stderr = (stderr + chunk.toString()).slice(-1500); });
    child.on("error", error => settle(error));
    child.on("close", (code, signal) => {
      if (finished) return;
      if (child === encoder) {
        settle(code === 0 ? undefined : new Error(`Audio encoding failed (${code || signal}): ${stderr}`));
      } else if ((code !== 0 || signal) && signal !== "SIGPIPE" && !(child === capture && stopping)) {
        settle(new Error(`RNNoise pipeline failed (${code || signal}): ${stderr}`));
      }
    });
  }
  for (const stream of [filter.stdin, encoder.stdin]) {
    stream?.on("error", error => {
      // A silence-terminated encoder may close its pipe before its close event.
      if ((error as NodeJS.ErrnoException).code !== "EPIPE") settle(error);
    });
  }
  capture.stdout!.pipe(filter.stdin!);
  filter.stdout!.pipe(encoder.stdin!);
  if (options.duration !== undefined) durationTimer = setTimeout(recording.stop, options.duration * 1000);
  return recording;
}
