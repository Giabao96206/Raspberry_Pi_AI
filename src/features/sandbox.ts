import { Worker } from "worker_threads";
import path from "path";
import { boundedJson, FeatureDefinition, FeatureHost, permissionFor } from "./types";

/** Generated JavaScript only enters QuickJS WASM, never Node eval/vm/require. */
export function runFeatureCode(
  feature: FeatureDefinition, input: unknown, host: FeatureHost,
  options: { timeoutMs?: number; signal?: AbortSignal; maxCalls?: number } = {},
): Promise<unknown> {
  boundedJson(input);
  if (options.signal?.aborted) return Promise.reject(new Error("Tác vụ đã dừng."));
  return new Promise((resolve, reject) => {
    const worker = new Worker(path.join(__dirname, "sandbox-worker.js"), {
      workerData: { source: feature.source, input },
      env: {}, resourceLimits: { maxOldGenerationSizeMb: 64, maxYoungGenerationSizeMb: 16, stackSizeMb: 2 },
    });
    let settled = false, calls = 0;
    const cleanup = () => { clearTimeout(timer); options.signal?.removeEventListener("abort", abort); void worker.terminate(); };
    const finish = (error?: Error, result?: unknown) => {
      if (settled) return;
      settled = true; cleanup();
      if (error) reject(error); else resolve(result);
    };
    const abort = () => finish(new Error("Tác vụ đã dừng."));
    const timer = setTimeout(() => finish(new Error("Code vượt thời gian cho phép.")), options.timeoutMs ?? 30000);
    options.signal?.addEventListener("abort", abort, { once: true });
    worker.on("error", () => finish(new Error("Bộ chạy code đã dừng do lỗi hoặc giới hạn tài nguyên.")));
    worker.on("exit", () => { if (!settled) finish(new Error("Bộ chạy code kết thúc trước khi có kết quả.")); });
    worker.on("message", async message => {
      if (settled) return;
      if (message?.type === "done") {
        try { boundedJson(message.result); finish(undefined, message.result); } catch (error) { finish(error as Error); }
        return;
      }
      if (message?.type === "error") { finish(new Error(String(message.error).slice(0, 1200))); return; }
      if (message?.type !== "call" || !Number.isSafeInteger(message.id)) { finish(new Error("Giao thức bộ chạy không hợp lệ.")); return; }
      try {
        if (++calls > (options.maxCalls ?? 256)) throw new Error("Code vượt giới hạn số lần gọi API.");
        boundedJson(message.args);
        const permission = permissionFor(message.method, message.args);
        if (!feature.permissions.includes(permission as any)) throw new Error(`Chưa cấp quyền ${permission}.`);
        const result = await host(message.method, message.args);
        if (!settled) worker.postMessage({ id: message.id, result: JSON.parse(boundedJson(result)) });
      } catch (error) {
        // Fail closed: generated code cannot swallow a denied capability and
        // continue executing effects under a different identity.
        finish(error instanceof Error ? error : new Error("API thất bại."));
      }
    });
  });
}
