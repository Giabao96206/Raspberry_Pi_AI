import { ChildProcessWithoutNullStreams, spawn } from "child_process";
import path from "path";
import readline from "readline";
import type { Status } from "./display";

export const oledExpressions = ["neutral", "happy", "sad", "angry", "surprised", "worried", "sleepy", "laughing", "wink", "excited", "cool", "confused", "sick", "embarrassed", "love", "singing", "focused", "thinking", "listening"];
export type OledControl = { mode: "get" | "auto" | "text" | "expression" | "eyes" | "status" | "off";
  text?: string; expression?: string; contrast?: number; duration_seconds?: number; font_size?: number };
export function validateOledControl(value: any): OledControl {
  if (!value || !["get", "auto", "text", "expression", "eyes", "status", "off"].includes(value.mode)) throw new Error("Chế độ OLED không hợp lệ.");
  if (value.mode === "text" && (typeof value.text !== "string" || !value.text.trim() || value.text.length > 1200)) throw new Error("Nội dung OLED cần 1–1200 ký tự.");
  if (value.mode === "expression" && !oledExpressions.includes(value.expression)) throw new Error("Biểu cảm OLED không được hỗ trợ.");
  for (const [key, minimum, maximum] of [["contrast", 0, 255], ["duration_seconds", 0, 86400], ["font_size", 8, 32]] as const) {
    if (value[key] !== undefined && (!Number.isInteger(value[key]) || value[key] < minimum || value[key] > maximum)) throw new Error(`Giá trị ${key} ngoài giới hạn.`);
  }
  return { mode: value.mode, ...(value.mode === "text" ? { text: value.text } : {}),
    ...(value.mode === "expression" ? { expression: value.expression } : {}),
    ...(value.contrast !== undefined ? { contrast: value.contrast } : {}),
    ...(value.duration_seconds !== undefined ? { duration_seconds: value.duration_seconds } : {}),
    ...(value.font_size !== undefined ? { font_size: value.font_size } : {}) };
}

export class OledDisplayService {
  private process: ChildProcessWithoutNullStreams | null = null;
  private enabled: boolean;
  private stopped = false;
  private ready = false;
  private sequence = 0;
  private pending = new Map<number, { resolve: (value: any) => void; reject: (error: Error) => void; timer: NodeJS.Timeout }>();
  private override?: { control: OledControl; expiresAt?: number };

  constructor() {
    this.enabled = parseBoolEnv("OLED_ENABLED", false);
    if (this.enabled) this.start();
  }

  private start(): void {
    const scriptPath = path.resolve(__dirname, "../../python/oled_display.py");
    const child = spawn("python3", [scriptPath], {
      cwd: path.resolve(__dirname, "../.."),
      env: process.env,
      stdio: ["pipe", "pipe", "pipe"],
    });
    this.process = child;
    readline.createInterface({ input: child.stdout }).on("line", line => {
      try {
        const message = JSON.parse(line);
        if (message.event === "ready") { this.ready = true; return; }
        const request = this.pending.get(message.id);
        if (message.event === "control_ack" && request) {
          this.pending.delete(message.id); clearTimeout(request.timer);
          if (message.ok) request.resolve(message.result); else request.reject(new Error(message.error || "OLED từ chối yêu cầu."));
        }
      } catch { /* Worker diagnostics are emitted on stderr. */ }
    });
    child.stderr.on("data", (chunk: Buffer) => {
      const message = chunk.toString("utf8").trim();
      if (message) console.log(message);
    });
    child.stdin.on("error", (error: NodeJS.ErrnoException) => {
      // A hardware initialization failure can close the worker before queued
      // startup updates are flushed. OLED is optional, so never let EPIPE stop
      // the chatbot, web display, or robot controller.
      if (error.code !== "EPIPE") {
        console.warn("[OLED] Input pipe error:", error.message);
      }
    });
    child.once("error", (error) => {
      console.warn("[OLED] Worker error:", error.message);
    });
    child.once("exit", (code, signal) => {
      this.process = null;
      this.ready = false;
      this.failPending();
      if (!this.stopped) {
        console.warn(`[OLED] Worker exited (code=${code}, signal=${signal})`);
      }
    });
  }

  async control(input: OledControl): Promise<unknown> {
    const control = validateOledControl(input);
    if (control.mode === "get") {
      if (this.override?.expiresAt && this.override.expiresAt <= Date.now()) this.override = undefined;
      return { enabled: this.enabled, ready: this.ready, override: this.override?.control || { mode: "auto" } };
    }
    if (!this.enabled || !this.ready || !this.process) throw new Error("OLED chưa sẵn sàng hoặc chưa được bật.");
    const id = ++this.sequence;
    const result = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error("Chưa xác nhận được kết quả OLED; không tự thử lại.")); }, 3000);
      this.pending.set(id, { resolve, reject, timer });
      this.send({ id, control });
    });
    if (control.mode === "auto") this.override = undefined;
    else this.override = { control, ...(control.duration_seconds ? { expiresAt: Date.now() + control.duration_seconds * 1000 } : {}) };
    return result;
  }

  private failPending(): void {
    for (const request of this.pending.values()) { clearTimeout(request.timer); request.reject(new Error("OLED worker đã dừng.")); }
    this.pending.clear();
  }

  updateDisplay(status: Status): void {
    this.send({
      display: {
        status: status.status,
        emoji: status.emoji,
        text: status.text,
        battery_level: status.battery_level,
        wifi_signal_level: status.wifi_signal_level,
        music_progress: status.music_progress,
        music_duration_ms: status.music_duration_ms,
      },
    });
  }

  updateRobot(robot: Record<string, unknown>): void {
    this.send({ robot });
  }

  private send(payload: Record<string, unknown>): void {
    const child = this.process;
    if (
      !this.enabled ||
      !child ||
      child.killed ||
      child.stdin.destroyed ||
      child.stdin.writableEnded ||
      !child.stdin.writable
    ) {
      return;
    }
    try {
      child.stdin.write(`${JSON.stringify(payload)}\n`);
    } catch (error: any) {
      console.warn("[OLED] Failed to send update:", error?.message || error);
    }
  }

  close(): void {
    this.stopped = true;
    this.ready = false; this.failPending();
    const child = this.process;
    this.process = null;
    if (!child) return;
    try {
      child.stdin.end();
    } catch {
      // The worker may already be exiting.
    }
    setTimeout(() => {
      if (child.exitCode === null && !child.killed) child.kill("SIGTERM");
    }, 800).unref();
  }
}

function parseBoolEnv(key: string, defaultValue: boolean): boolean {
  const raw = process.env[key];
  if (!raw) return defaultValue;
  return raw.toLowerCase() === "true" || raw === "1";
}
