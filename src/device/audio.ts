import { playWithSpeechVisual, stopSpeechVisual } from "./speech-visual";
import { sherpaVadEnabled, recordVadSpeech, cancelVadRecordings, waitForVadMicrophone } from "./sherpa-vad";
import { spawn, ChildProcess } from "child_process";
import { readFileSync } from "fs";
import { isEmpty, noop, set } from "lodash";
import dotenv from "dotenv";
import { ttsServer, asrServer } from "../cloud-api/server";
import { pluginRegistry } from "../plugin";
import type { ASRPlugin, TTSPlugin, AudioFormat } from "../plugin";
import { ASRServer, TTSResult, TTSServer } from "../type";
import { webAudioBridge } from "./web-audio-bridge";
import { waitForWakeMicrophone } from "./vietnamese-wakeword";

import { denoiserBinary, startDenoisedRecording, cancelDenoisedRecordings, waitForDenoisedMicrophone } from "./denoised-recording";

export { getDynamicVoiceDetectLevel } from "./voice-detect";

dotenv.config();

const detectWhisplaySoundCardRef = (): string | undefined => {
  try {
    const cards = readFileSync("/proc/asound/cards", "utf8");
    const line = cards
      .split("\n")
      .find((item) => /whisplaysound|wm8960soundcard|es8389soundcard/i.test(item));
    const nameMatch = line?.match(/\[([^\]]+)\]/);
    if (nameMatch?.[1]) {
      return nameMatch[1].trim();
    }
    const indexMatch = line?.match(/^\s*(\d+)\s+\[/);
    return indexMatch?.[1];
  } catch (e) {
    return undefined;
  }
};

const soundCardRef =
  process.env.SOUND_CARD_NAME ||
  process.env.SOUND_CARD_INDEX ||
  detectWhisplaySoundCardRef();
const defaultAlsaInputDevice = soundCardRef ? `hw:${soundCardRef},0` : "default";
const defaultAlsaOutputDevice = soundCardRef === "whisplaysound"
  ? "playback"
  : soundCardRef
    ? `plughw:${soundCardRef},0`
    : "default";
const alsaInputDevice = process.env.ALSA_INPUT_DEVICE || defaultAlsaInputDevice;
const alsaOutputDevice = process.env.ALSA_OUTPUT_DEVICE || defaultAlsaOutputDevice;
const normalizeAudioFormat = (value: string | undefined, fallback: AudioFormat): AudioFormat => {
  const normalized = (value || "").toLowerCase();
  return normalized === "wav" || normalized === "mp3" ? normalized : fallback;
};

const defaultTtsAudioFormat: AudioFormat = [TTSServer.gemini, TTSServer.piper].includes(ttsServer)
  ? "wav"
  : "mp3";

const selectedTtsPlugin = pluginRegistry.getPlugin("tts", ttsServer) as TTSPlugin | undefined;
const ttsAudioFormat: AudioFormat = normalizeAudioFormat(
  selectedTtsPlugin?.audioFormat,
  defaultTtsAudioFormat,
);

const useWavPlayer = ttsAudioFormat === "wav";
const MP3_SOX_GAIN_DB = "2";

const defaultAsrAudioFormat: AudioFormat = [
  ASRServer.vosk,
  ASRServer.whisper,
  ASRServer.whispercpp,
  ASRServer.sherpaonnx,
  ASRServer.whisperhttp,
  ASRServer.fasterwhisper,
  ASRServer.llm8850whisper,
].includes(asrServer)
  ? "wav"
  : "mp3";

const selectedAsrPlugin = pluginRegistry.getPlugin("asr", asrServer) as ASRPlugin | undefined;

export const recordFileFormat: AudioFormat = normalizeAudioFormat(
  selectedAsrPlugin?.audioFormat,
  defaultAsrAudioFormat,
);

function startPlayerProcess() {
  return null;
}

let recordingProcessList: ChildProcess[] = [];
let recordingGeneration = 0;
let currentRecordingReject: (reason?: any) => void = noop;

const removeRecordingProcess = (child: ChildProcess): void => {
  recordingProcessList = recordingProcessList.filter((item) => item !== child);
};

const killRecordingProcess = (child: ChildProcess): void => {
  console.log("Killing recording process", child.pid);
  try {
    child.kill("SIGINT");
  } catch (e) { }
  removeRecordingProcess(child);
};

const killAllRecordingProcesses = (): void => {
  recordingProcessList.forEach((child) => {
    killRecordingProcess(child);
  });
  recordingProcessList.length = 0;
};

export const playWakeupChime = (): Promise<void> => {
  return new Promise((resolve) => {
    let finished = false;
    const done = () => {
      if (finished) {
        return;
      }
      finished = true;
      resolve();
    };

    //     play -n \
    // synth 0.10 sine 720 vol 0.4 : \
    // synth 0.12 sine 980 vol 0.35 : \
    // synth 0.14 sine 1320 vol 0.3 \
    // fade q 0.02 0.30 0.08 gain -30

    const chimeProcess = spawn("sox", [
      "-q",
      "-n",
      "-t",
      "alsa",
      alsaOutputDevice,
      "synth",
      "0.10",
      "sine",
      "720",
      "vol",
      "0.4",
      ":",
      "synth",
      "0.12",
      "sine",
      "980",
      "vol",
      "0.35",
      ":",
      "synth",
      "0.14",
      "sine",
      "1320",
      "vol",
      "0.3",
      "fade",
      "q",
      "0.02",
      "0.30",
      "0.08",
      "gain",
      "-30",
    ]);

    chimeProcess.on("error", done);
    chimeProcess.on("exit", done);

    setTimeout(done, 1500);
  });
};

const recordAudio = async (
  outputPath: string,
  duration: number = 10,
  voiceDetectLevel: number = 30,
  localMicrophone: boolean = false,
): Promise<string> => {
  // Delegate to browser microphone when web audio is enabled and a client is connected.
  if (!localMicrophone && webAudioBridge.isAvailable()) {
    console.log(`[WebAudio] Starting browser recording, max ${duration} seconds...`);
    return webAudioBridge.startRecording(outputPath, duration);
  }

  const generation = recordingGeneration;
  await waitForWakeMicrophone();
  await waitForDenoisedMicrophone();
  await waitForVadMicrophone();
  if (generation !== recordingGeneration) throw new Error("Recording cancelled");
  const denoiser = denoiserBinary();
  if (sherpaVadEnabled()) return recordVadSpeech({
    device: alsaInputDevice, denoiser, output: outputPath, format: recordFileFormat, duration,
  });
  if (denoiser) return startDenoisedRecording(denoiser, {
    device: alsaInputDevice, format: recordFileFormat, output: outputPath,
    duration, voiceLevel: voiceDetectLevel,
  }).result;
  return new Promise((resolve, reject) => {
    const args = [
      "-t",
      "alsa",
      alsaInputDevice,
      "-t",
      recordFileFormat,
      "-c",
      "1",
      "-r",
      "16000",
      outputPath,
      "silence",
      "1",
      "0.1",
      `${voiceDetectLevel}%`,
      "1",
      "0.7",
      `${voiceDetectLevel}%`,
    ];
    console.log(`Starting recording, maximum ${duration} seconds...`);
    currentRecordingReject = reject;
    const recordingProcess = spawn("sox", args);

    recordingProcess.on("error", (err) => {
      killAllRecordingProcesses();
      reject(err);
    });

    recordingProcess.stdout?.on("data", (data) => {
      console.log(data.toString());
    });
    recordingProcess.stderr?.on("data", (data) => {
      console.error(data.toString());
    });

    recordingProcess.on("exit", (code) => {
      removeRecordingProcess(recordingProcess);
      if (code && code !== 0) {
        reject(code);
        return;
      }
      resolve(outputPath);
    });
    recordingProcessList.push(recordingProcess);

    // Set a timeout to kill the recording process after the specified duration
    setTimeout(() => {
      if (recordingProcessList.includes(recordingProcess)) {
        killRecordingProcess(recordingProcess);
        resolve(outputPath);
      }
    }, duration * 1000);
  });
};

const recordAudioManually = (
  outputPath: string
): { result: Promise<string>; stop: () => void } => {
  // Delegate to browser microphone when web audio is enabled and a client is connected.
  if (webAudioBridge.isAvailable()) {
    console.log(`[WebAudio] Starting manual browser recording...`);
    return webAudioBridge.startManualRecording(outputPath);
  }

  const generation = recordingGeneration;
  let stopFunc: () => void = noop;
  let stopRequested = false;
  const result = waitForWakeMicrophone().then(waitForDenoisedMicrophone).then(waitForVadMicrophone).then(() => new Promise<string>((resolve, reject) => {
    if (generation !== recordingGeneration) { reject(new Error("Recording cancelled")); return; }
    if (stopRequested) { resolve(outputPath); return; }
    const denoiser = denoiserBinary();
    if (denoiser) {
      const recording = startDenoisedRecording(denoiser, {
        device: alsaInputDevice, format: recordFileFormat, output: outputPath,
      });
      stopFunc = recording.stop;
      recording.result.then(resolve, reject);
      return;
    }
    currentRecordingReject = reject;
    const recordingProcess = spawn("sox", [
      "-t",
      "alsa",
      alsaInputDevice,
      "-t",
      recordFileFormat,
      "-c",
      "1",
      "-r",
      "16000",
      outputPath,
    ]);

    recordingProcess.on("error", (err) => {
      removeRecordingProcess(recordingProcess);
      reject(err);
    });

    recordingProcess.stderr?.on("data", (data) => {
      console.error(data.toString());
    });
    recordingProcessList.push(recordingProcess);
    stopFunc = () => {
      killRecordingProcess(recordingProcess);
    };
    recordingProcess.on("exit", () => {
      removeRecordingProcess(recordingProcess);
      resolve(outputPath);
    });
  }));
  return {
    result,
    stop: () => { stopRequested = true; stopFunc(); },
  };
};

const stopRecording = (): void => {
  recordingGeneration++;
  // Also stop any in-progress web recording.
  webAudioBridge.stopRecording();
  cancelDenoisedRecordings();
  cancelVadRecordings();

  if (!isEmpty(recordingProcessList)) {
    killAllRecordingProcesses();
    try {
      currentRecordingReject();
    } catch (e) { }
    console.log("Recording stopped");
  } else {
    console.log("No recording process running");
  }
};

interface Player {
  isPlaying: boolean;
  process: ChildProcess | null;
}

const player: Player = {
  isPlaying: false,
  process: null,
};

setTimeout(() => {
  // startPlayerProcess is a legacy no-op. Never overwrite a real SoX child
  // that may already be playing the first response after startup.
  if (!player.process) {
    player.process = startPlayerProcess();
  }
}, 5000);

const playAudioDataRaw = (params: TTSResult): Promise<void> => {
  // Delegate to browser speaker when web audio is enabled and a client is connected.
  if (webAudioBridge.isAvailable()) {
    console.log("[WebAudio] Sending audio to browser for playback.");
    return webAudioBridge.playAudioData(params, ttsAudioFormat);
  }

  const { duration: audioDuration, filePath, base64, buffer } = params;
  if (audioDuration <= 0 || (!filePath && !base64 && !buffer)) {
    console.log("No audio data to play, skipping playback.");
    return Promise.resolve();
  }
  // Play a TTS file through SoX. Keep the child process tracked so pressing
  // the button, a timeout, or application shutdown can stop stale speech.
  if (filePath) {
    return new Promise<void>((resolve, reject) => {
      console.log("Playback duration:", audioDuration);
      player.isPlaying = true;
      const process = spawn("sox", [
        "-q",
        filePath,
        "-t",
        "alsa",
        alsaOutputDevice,
      ]);
      player.process = process;

      let stderr = "";
      let settled = false;
      process.stderr?.on("data", (data) => {
        stderr += data.toString();
      });

      const finish = (error?: unknown): void => {
        if (settled) return;
        settled = true;
        clearTimeout(watchdog);
        if (player.process === process) {
          player.process = null;
          player.isPlaying = false;
        }
        if (error !== undefined) {
          reject(error);
        } else {
          resolve();
        }
      };

      const watchdog = setTimeout(() => {
        if (settled) return;
        process.kill();
        console.error("Audio playback timed out.");
        finish();
      }, audioDuration + 2000);

      process.on("error", (error) => finish(error));
      process.on("exit", (code, signal) => {
        if (settled) return;
        if (code === 0) {
          console.log("Audio playback completed");
          finish();
          return;
        }
        if (signal) {
          console.log(`Audio playback stopped (${signal})`);
          finish();
          return;
        }
        if (stderr.trim()) {
          console.error(stderr.trim());
        }
        finish(code);
      });
    }).catch((error) => {
      console.error("Audio playback error:", error);
    });
  }

  // play wav/mp3 buffer based on configured TTS format
  return new Promise((resolve, reject) => {
    const audioBuffer = base64 ? Buffer.from(base64, "base64") : buffer;
    console.log("Playback duration:", audioDuration);
    player.isPlaying = true;

    if (ttsAudioFormat === "wav") {
      const process = spawn("sox", [
        "-q",
        "-t",
        "wav",
        "-",
        "-t",
        "alsa",
        alsaOutputDevice,
      ]);
      player.process = process;
      process.stdin?.on("error", (err) => {
        console.error("Sox stdin error:", err.message);
      });
      let stderr = "";
      process.stderr?.on("data", (data) => {
        stderr += data.toString();
      });
      let settled = false;
      const watchdog = setTimeout(() => {
        if (settled) return;
        settled = true;
        player.isPlaying = false;
        if (player.process === process) {
          player.process = null;
        }
        process.kill();
        console.error("Audio playback timed out.");
        resolve();
      }, audioDuration + 2000);
      process.on("exit", (code) => {
        if (settled) return;
        settled = true;
        clearTimeout(watchdog);
        player.isPlaying = false;
        if (player.process === process) {
          player.process = null;
        }
        if (code !== 0) {
          console.error(`Audio playback error: ${code}`);
          if (stderr.trim()) {
            console.error(stderr.trim());
          }
          reject(code);
        } else {
          console.log("Audio playback completed");
          resolve();
        }
      });
      process.stdin?.end(audioBuffer);
      return;
    }

    const process = spawn("sox", [
      "-q",
      "-t",
      "mp3",
      "-",
      "-t",
      "alsa",
      alsaOutputDevice,
      "gain",
      MP3_SOX_GAIN_DB,
    ]);
    player.process = process;
    process.stdin?.on("error", (err) => {
      console.error("Sox stdin error:", err.message);
    });
    let stderr = "";
    process.stderr?.on("data", (data) => {
      stderr += data.toString();
    });
    let settled = false;
    const watchdog = setTimeout(() => {
      if (settled) return;
      settled = true;
      player.isPlaying = false;
      if (player.process === process) {
        player.process = null;
      }
      process.kill();
      console.error("Audio playback timed out.");
      resolve();
    }, audioDuration + 2000);
    process.on("exit", (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(watchdog);
      player.isPlaying = false;
      if (player.process === process) {
        player.process = null;
      }
      if (code !== 0) {
        console.error(`Audio playback error: ${code}`);
        if (stderr.trim()) {
          console.error(stderr.trim());
        }
        reject(code);
      } else {
        console.log("Audio playback completed");
        resolve();
      }
    });
    process.stdin?.end(audioBuffer);
  });
};

const playAudioData = (params: TTSResult): Promise<void> =>
  playWithSpeechVisual(params, () => playAudioDataRaw(params), webAudioBridge.isAvailable());

const stopPlaying = (): void => {
  stopSpeechVisual();
  // Also stop any in-progress web playback.
  webAudioBridge.stopPlayback();

  const process = player.process;
  if (process) {
    try {
      console.log("Stopping audio playback");
      process.stdin?.end();
      process.kill();
    } catch { }
    if (player.process === process) {
      player.process = null;
    }
    player.isPlaying = false;
  } else {
    player.isPlaying = false;
    console.log("No audio currently playing");
  }
};

const cleanupAudioPlayer = (): void => {
  cancelDenoisedRecordings();
  cancelVadRecordings();
  try {
    if (player.process) {
      player.process.stdin?.end();
      player.process.kill();
      player.process = null;
    }
  } catch { }
  player.isPlaying = false;
};

// Close audio playback on both interactive and service shutdown. The main
// application owns process exit so its display/Piper cleanup can also run.
process.on("SIGINT", cleanupAudioPlayer);
process.on("SIGTERM", cleanupAudioPlayer);

/**
 * Kill the persistent TTS player process to free the ALSA device.
 * Resolves once the process has fully exited AND a post-exit settling
 * delay has elapsed so that ALSA fully releases the hardware.
 * Must be paired with restoreAudioPlayer() when done.
 */
const releaseAudioPlayer = (): Promise<void> => {
  const proc = player.process;
  player.process = null;
  player.isPlaying = false;

  if (!proc) {
    return Promise.resolve();
  }

  const waitForExit = new Promise<void>((resolve) => {
    if (proc.exitCode !== null || proc.signalCode !== null) {
      resolve();
      return;
    }

    const timeout = setTimeout(resolve, 3000);

    proc.once("exit", () => {
      clearTimeout(timeout);
      resolve();
    });

    try {
      proc.stdin?.end();
      proc.kill();
    } catch {}
  });

  // After process exit, wait for ALSA device to fully release
  return waitForExit.then(() => new Promise((r) => setTimeout(r, 500)));
};

/**
 * Recreate the persistent TTS player process after releaseAudioPlayer().
 */
const restoreAudioPlayer = (): void => {
  if (!player.process) {
    player.process = startPlayerProcess();
  }
};

export {
  recordAudio,
  recordAudioManually,
  stopRecording,
  playAudioData,
  stopPlaying,
  releaseAudioPlayer,
  restoreAudioPlayer,
};
