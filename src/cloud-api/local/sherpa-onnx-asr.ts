import fs from "fs";
import path from "path";
import { ChildProcessWithoutNullStreams, spawn } from "child_process";

type SherpaEnv = Record<string, string | undefined>;

type PendingRequest = {
  resolve: (text: string) => void;
  timeout: NodeJS.Timeout;
};

const positiveInt = (value: string | undefined, fallback: number): number => {
  const parsed = Number.parseInt(value || "", 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
};

const sentenceCase = (text: string): string => {
  const normalized = text.replace(/\s+/g, " ").trim();
  if (!normalized || normalized !== normalized.toLocaleUpperCase("vi")) {
    return normalized;
  }
  const lower = normalized.toLocaleLowerCase("vi");
  return lower.charAt(0).toLocaleUpperCase("vi") + lower.slice(1);
};

export const createSherpaOnnxRecognizer = (env: SherpaEnv) => {
  const pythonBinary = path.resolve(
    env.SHERPA_ONNX_PYTHON ||
      path.join(process.cwd(), "data/venv-sherpa/bin/python"),
  );
  const workerScript = path.resolve(
    env.SHERPA_ONNX_WORKER ||
      path.join(process.cwd(), "python/sherpa_asr_worker.py"),
  );
  const modelDir = path.resolve(
    env.SHERPA_ONNX_MODEL_DIR ||
      path.join(
        process.cwd(),
        "data/models/sherpa-onnx-zipformer-vi-30M-int8-2026-02-09",
      ),
  );
  const threads = positiveInt(env.SHERPA_ONNX_THREADS, 2);
  const requestTimeoutMs = positiveInt(env.SHERPA_ONNX_TIMEOUT_MS, 10000);

  let worker: ChildProcessWithoutNullStreams | null = null;
  let stdoutBuffer = "";
  let nextRequestId = 1;
  let readyPromise: Promise<boolean> | null = null;
  let readyResolve: ((ready: boolean) => void) | null = null;
  const pending = new Map<number, PendingRequest>();

  const configurationError = (): string | null => {
    const required = [
      pythonBinary,
      workerScript,
      path.join(modelDir, "encoder.int8.onnx"),
      path.join(modelDir, "decoder.onnx"),
      path.join(modelDir, "joiner.int8.onnx"),
      path.join(modelDir, "tokens.txt"),
    ];
    const missing = required.find((item) => !fs.existsSync(item));
    return missing ? `Required local ASR file not found: ${missing}` : null;
  };

  const settleAll = (): void => {
    for (const request of pending.values()) {
      clearTimeout(request.timeout);
      request.resolve("");
    }
    pending.clear();
  };

  const handleWorkerLine = (line: string): void => {
    let payload: any;
    try {
      payload = JSON.parse(line);
    } catch {
      console.warn(`[SherpaONNX] Ignoring invalid worker output: ${line}`);
      return;
    }
    if (payload.event === "ready") {
      console.log(
        `[SherpaONNX] Offline Vietnamese ASR ready: threads=${threads}, model=${path.basename(modelDir)}`,
      );
      readyResolve?.(true);
      readyResolve = null;
      return;
    }

    const id = Number(payload.id);
    const request = pending.get(id);
    if (!request) return;
    pending.delete(id);
    clearTimeout(request.timeout);
    if (payload.error) {
      console.error(`[SherpaONNX] ${payload.error}`);
      request.resolve("");
      return;
    }
    console.log(`[SherpaONNX] Recognition time: ${payload.elapsed_ms}ms`);
    request.resolve(sentenceCase(String(payload.text || "")));
  };

  const startWorker = (): Promise<boolean> => {
    if (worker && !worker.killed && readyPromise) return readyPromise;

    const error = configurationError();
    if (error) {
      console.error(`[SherpaONNX] ${error}`);
      return Promise.resolve(false);
    }

    readyPromise = new Promise<boolean>((resolve) => {
      readyResolve = resolve;
    });
    worker = spawn(
      pythonBinary,
      [workerScript, "--model-dir", modelDir, "--threads", String(threads)],
      { stdio: ["pipe", "pipe", "pipe"] },
    );

    worker.stdout.setEncoding("utf8");
    worker.stdout.on("data", (chunk: string) => {
      stdoutBuffer += chunk;
      let newlineAt = stdoutBuffer.indexOf("\n");
      while (newlineAt >= 0) {
        const line = stdoutBuffer.slice(0, newlineAt).trim();
        stdoutBuffer = stdoutBuffer.slice(newlineAt + 1);
        if (line) handleWorkerLine(line);
        newlineAt = stdoutBuffer.indexOf("\n");
      }
    });
    worker.stderr.setEncoding("utf8");
    worker.stderr.on("data", (chunk: string) => {
      const message = chunk.trim();
      if (message) console.error(`[SherpaONNX worker] ${message}`);
    });
    worker.on("error", (spawnError) => {
      console.error(`[SherpaONNX] Failed to start worker: ${spawnError.message}`);
      readyResolve?.(false);
      readyResolve = null;
    });
    worker.on("close", (code, signal) => {
      if (code !== 0 && signal !== "SIGTERM") {
        console.error(
          `[SherpaONNX] Worker exited with code ${code}${signal ? ` (${signal})` : ""}`,
        );
      }
      readyResolve?.(false);
      readyResolve = null;
      worker = null;
      readyPromise = null;
      settleAll();
    });

    const startupTimeout = setTimeout(() => {
      if (readyResolve) {
        console.error("[SherpaONNX] Worker startup timed out");
        readyResolve(false);
        readyResolve = null;
        worker?.kill("SIGTERM");
      }
    }, 15000);
    readyPromise.finally(() => clearTimeout(startupTimeout));
    return readyPromise;
  };

  const stopWorker = (): void => {
    if (worker && !worker.killed) {
      worker.kill("SIGTERM");
    }
    worker = null;
    readyPromise = null;
    settleAll();
  };

  process.once("SIGINT", stopWorker);
  process.once("SIGTERM", stopWorker);
  void startWorker();

  return async (audioFilePath: string): Promise<string> => {
    if (!fs.existsSync(audioFilePath)) {
      console.error(`[SherpaONNX] Audio file does not exist: ${audioFilePath}`);
      return "";
    }
    if (!(await startWorker()) || !worker?.stdin.writable) {
      return "";
    }

    const id = nextRequestId++;
    return await new Promise<string>((resolve) => {
      const timeout = setTimeout(() => {
        pending.delete(id);
        console.error(
          `[SherpaONNX] Recognition timed out after ${requestTimeoutMs}ms`,
        );
        resolve("");
      }, requestTimeoutMs);
      pending.set(id, { resolve, timeout });
      worker!.stdin.write(
        `${JSON.stringify({ id, path: path.resolve(audioFilePath) })}\n`,
      );
    });
  };
};
