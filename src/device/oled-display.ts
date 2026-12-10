import { ChildProcessWithoutNullStreams, spawn } from "child_process";
import path from "path";
import type { Status } from "./display";

export class OledDisplayService {
  private process: ChildProcessWithoutNullStreams | null = null;
  private enabled: boolean;
  private stopped = false;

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
    child.stdout.on("data", (chunk: Buffer) => {
      const message = chunk.toString("utf8").trim();
      if (message) console.log(message);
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
      if (!this.stopped) {
        console.warn(`[OLED] Worker exited (code=${code}, signal=${signal})`);
      }
    });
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
