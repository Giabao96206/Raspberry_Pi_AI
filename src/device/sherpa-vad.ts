import { ChildProcess, spawn } from "child_process";
import { existsSync, writeFileSync } from "fs";
import { resolve } from "path";

export const sherpaVadEnabled = (): boolean => process.env.SHERPA_VAD_ENABLED === "true";
const bounded = (value: string | undefined, fallback: number, min: number, max: number): number => {
  const number = Number(value || fallback);
  return Number.isFinite(number) ? Math.max(min, Math.min(max, number)) : fallback;
};
export function vadCommand(): { python: string; args: string[] } {
  const python = process.env.SHERPA_VAD_PYTHON || process.env.SHERPA_ONNX_PYTHON || resolve("data/venv-sherpa/bin/python");
  const model = process.env.SHERPA_VAD_MODEL || resolve("data/models/silero-vad/silero_vad.onnx");
  if (!existsSync(model)) throw new Error(`Silero VAD model missing: ${model}. Run bash scripts/setup-sherpa-vad.sh`);
  return { python, args: [resolve(__dirname, "../../python/sherpa_vad_worker.py"), "--model", model,
    "--threshold", String(bounded(process.env.SHERPA_VAD_THRESHOLD, 0.5, 0.05, 0.95)),
    "--silence", String(bounded(process.env.SHERPA_VAD_MIN_SILENCE_SEC, 0.7, 0.2, 3)),
    "--min-speech", String(bounded(process.env.SHERPA_VAD_MIN_SPEECH_SEC, 0.25, 0.1, 1)),
    "--max-speech", String(bounded(process.env.SHERPA_VAD_MAX_SPEECH_SEC, 12, 2, 20))] };
}

export function writePcmWav(output: string, pcm: Buffer): void {
  const header = Buffer.alloc(44);
  header.write("RIFF"); header.writeUInt32LE(36 + pcm.length, 4);
  header.write("WAVEfmt ", 8); header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); header.writeUInt16LE(1, 22);
  header.writeUInt32LE(16000, 24); header.writeUInt32LE(32000, 28);
  header.writeUInt16LE(2, 32); header.writeUInt16LE(16, 34);
  header.write("data", 36); header.writeUInt32LE(pcm.length, 40);
  writeFileSync(output, Buffer.concat([header, pcm]));
}

interface CaptureOptions {
  device: string;
  denoiser?: string;
  onSpeech: (pcm: Buffer) => void;
  onError: (error: Error) => void;
}
export interface VadCapture { stop: () => void; cancel: () => void; released: Promise<void>; }
let released: Promise<void> = Promise.resolve();
export const waitForVadMicrophone = (): Promise<void> => released;

/** The same filtered microphone stream is used for wake phrases and questions. */
export function startVadCapture(options: CaptureOptions): VadCapture {
  const command = vadCommand(); // Validate before opening the microphone.
  const capture = spawn("sox", ["-q", "-t", "alsa", options.device, "-t", "raw",
    "-r", options.denoiser ? "48000" : "16000", "-c", "1", "-b", "16", "-e", "signed-integer", "-"],
    { stdio: ["ignore", "pipe", "pipe"] });
  const children: ChildProcess[] = [capture];
  let output = capture.stdout!;
  if (options.denoiser) {
    const filter = spawn(options.denoiser, [], { stdio: ["pipe", "pipe", "pipe"] });
    const resample = spawn("sox", ["-q", "-t", "raw", "-r", "48000", "-c", "1", "-b", "16",
      "-e", "signed-integer", "-", "-t", "raw", "-r", "16000", "-"],
      { stdio: ["pipe", "pipe", "pipe"] });
    children.push(filter, resample);
    output.pipe(filter.stdin!); filter.stdout!.pipe(resample.stdin!);
    output = resample.stdout!;
  }
  const worker = spawn(command.python, command.args, { stdio: ["pipe", "pipe", "pipe"] });
  children.push(worker);
  output.pipe(worker.stdin!);
  let cancelled = false;
  let stopped = false;
  let failed = false;
  let text = "";
  let watchdog: NodeJS.Timeout | undefined;
  const kill = () => {
    for (const child of children) {
      if (child.exitCode === null && child.signalCode === null) {
        child.kill("SIGTERM");
        const force = setTimeout(() => child.kill("SIGKILL"), 1000);
        force.unref(); child.once("close", () => clearTimeout(force));
      }
    }
  };
  const fail = (error: Error) => {
    if (cancelled || failed) return;
    failed = true; options.onError(error); kill();
  };
  const closed = children.map(child => new Promise<void>(done => child.once("close", done)));
  released = Promise.all(closed).then(() => { clearTimeout(watchdog); });
  worker.stdout!.on("data", (chunk: Buffer) => {
    if (cancelled || failed) return;
    text += chunk.toString();
    if (text.length > 2_000_000) { fail(new Error("VAD response too large")); return; }
    let newline: number;
    while ((newline = text.indexOf("\n")) >= 0) {
      const line = text.slice(0, newline); text = text.slice(newline + 1);
      try {
        const event = JSON.parse(line);
        if (event.event === "speech" && !cancelled) {
          const pcm = Buffer.from(event.pcm, "base64");
          if (pcm.length > 0 && pcm.length % 2 === 0) options.onSpeech(pcm);
        }
      } catch (error) { fail(new Error(`Invalid VAD response: ${error}`)); }
    }
  });
  for (const child of children) {
    let errors = "";
    child.stderr?.on("data", chunk => { errors = (errors + chunk.toString()).slice(-2000); });
    child.on("error", fail);
    child.stdin?.on("error", error => { if ((error as NodeJS.ErrnoException).code !== "EPIPE") fail(error); });
    child.on("close", (code, signal) => {
      if (cancelled || failed) return;
      if (code !== 0 && !(child === capture && stopped)) fail(new Error(`VAD pipeline exited (${code || signal}): ${errors}`));
      // A worker exiting before input EOF must not leave ALSA held open.
      if (child === worker) kill();
    });
  }
  return {
    released,
    stop: () => {
      if (stopped || cancelled) return;
      stopped = true; capture.kill("SIGINT");
      watchdog = setTimeout(() => fail(new Error("VAD pipeline drain timed out")), 4000);
    },
    cancel: () => { cancelled = true; kill(); },
  };
}

const recordings = new Set<() => void>();
export const cancelVadRecordings = (): void => { for (const cancel of recordings) cancel(); };

export function recordVadSpeech(options: {device: string; denoiser?: string; output: string; format: "wav" | "mp3"; duration: number}): Promise<string> {
  return new Promise((resolveResult, reject) => {
    let done = false;
    let speech: Buffer | undefined;
    let encoder: ChildProcess | undefined;
    let capture: VadCapture;
    const finish = (error?: Error) => {
      if (done) return;
      done = true; clearTimeout(timer); recordings.delete(cancel);
      if (error) { capture.cancel(); encoder?.kill("SIGTERM"); reject(error); }
      else resolveResult(options.output);
    };
    const cancel = () => finish(new Error("Recording cancelled"));
    capture = startVadCapture({...options,
      onSpeech: pcm => { if (!speech && !done) { speech = pcm; capture.cancel(); } },
      onError: error => finish(error),
    });
    recordings.add(cancel);
    const timer = setTimeout(capture.stop, options.duration * 1000);
    capture.released.then(() => {
      if (done) return;
      if (!speech) { finish(Object.assign(new Error("No speech detected"), {code: "NO_SPEECH"})); return; }
      if (options.format === "wav") {
        try { writePcmWav(options.output, speech); finish(); } catch (error) { finish(error as Error); }
      } else {
        encoder = spawn("sox", ["-q", "-t", "raw", "-r", "16000", "-b", "16", "-e", "signed-integer", "-c", "1", "-", "-t", "mp3", options.output]);
        encoder.on("error", finish);
        encoder.stdin?.on("error", finish);
        encoder.on("close", code => finish(code === 0 ? undefined : new Error("VAD MP3 encoding failed")));
        encoder.stdin?.end(speech);
      }
    });
  });
}
