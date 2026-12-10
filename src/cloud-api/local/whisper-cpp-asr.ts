import fs from "fs";
import path from "path";
import { spawn } from "child_process";

type WhisperCppEnv = Record<string, string | undefined>;

const ANSI_ESCAPE_RE = /\x1B(?:[@-Z\\-_]|\[[0-?]*[ -/]*[@-~])/g;
const NON_SPEECH_RESULT_RE = /^\s*[\[(](?:blank_audio|silence|music|âm nhạc|im lặng)[\])]\s*$/i;

const positiveInt = (value: string | undefined, fallback: number): number => {
  const parsed = Number.parseInt(value || "", 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
};

export const createWhisperCppRecognizer = (env: WhisperCppEnv) => {
  const binaryPath = path.resolve(
    env.WHISPER_CPP_BINARY ||
      path.join(process.cwd(), "data/whisper.cpp/build/bin/whisper-cli"),
  );
  const modelPath = path.resolve(
    env.WHISPER_CPP_MODEL_PATH ||
      path.join(process.cwd(), "data/models/ggml-small-q5_1.bin"),
  );
  const language = (env.WHISPER_CPP_LANGUAGE || "vi").trim() || "vi";
  const threads = positiveInt(env.WHISPER_CPP_THREADS, 4);
  const audioContext = positiveInt(env.WHISPER_CPP_AUDIO_CONTEXT, 768);
  const timeoutMs = positiveInt(env.WHISPER_CPP_TIMEOUT_MS, 90000);
  const prompt = (env.WHISPER_CPP_PROMPT || "").trim();

  const configurationError = (): string | null => {
    if (!fs.existsSync(binaryPath)) {
      return `whisper.cpp binary not found: ${binaryPath}`;
    }
    if (!fs.existsSync(modelPath)) {
      return `whisper.cpp model not found: ${modelPath}`;
    }
    return null;
  };

  const initialError = configurationError();
  if (initialError) {
    console.error(`[WhisperCpp] ${initialError}`);
  } else {
    console.log(
      `[WhisperCpp] Offline ASR ready: model=${path.basename(modelPath)}, language=${language}, threads=${threads}, audio_context=${audioContext}`,
    );
  }

  return async (audioFilePath: string): Promise<string> => {
    const error = configurationError();
    if (error) {
      console.error(`[WhisperCpp] ${error}`);
      return "";
    }
    if (!fs.existsSync(audioFilePath)) {
      console.error(`[WhisperCpp] Audio file does not exist: ${audioFilePath}`);
      return "";
    }

    const args = [
      "-m",
      modelPath,
      "-f",
      path.resolve(audioFilePath),
      "-l",
      language,
      "-t",
      String(threads),
      "-ac",
      String(audioContext),
      "-bo",
      "2",
      "-bs",
      "1",
      "-np",
      "-nt",
      "-sns",
    ];
    if (prompt) {
      args.push("--prompt", prompt);
    }

    return await new Promise<string>((resolve) => {
      const child = spawn(binaryPath, args, {
        stdio: ["ignore", "pipe", "pipe"],
      });
      let stdout = "";
      let stderr = "";
      let settled = false;

      const finish = (text: string): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        resolve(text);
      };

      const timeout = setTimeout(() => {
        console.error(`[WhisperCpp] Recognition timed out after ${timeoutMs}ms`);
        child.kill("SIGTERM");
        finish("");
      }, timeoutMs);

      child.stdout?.setEncoding("utf8");
      child.stdout?.on("data", (chunk: string) => {
        stdout += chunk;
      });
      child.stderr?.setEncoding("utf8");
      child.stderr?.on("data", (chunk: string) => {
        stderr += chunk;
      });

      child.on("error", (spawnError) => {
        console.error(`[WhisperCpp] Failed to start: ${spawnError.message}`);
        finish("");
      });
      child.on("close", (code, signal) => {
        if (settled) return;
        if (code !== 0) {
          console.error(
            `[WhisperCpp] Exited with code ${code}${signal ? ` (${signal})` : ""}`,
          );
          if (stderr.trim()) {
            console.error(`[WhisperCpp] ${stderr.trim()}`);
          }
          finish("");
          return;
        }

        const result = stdout
          .replace(ANSI_ESCAPE_RE, "")
          .replace(/\s+/g, " ")
          .trim();
        finish(NON_SPEECH_RESULT_RE.test(result) ? "" : result);
      });
    });
  };
};
