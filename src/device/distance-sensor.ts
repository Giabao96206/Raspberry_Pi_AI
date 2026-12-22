import { ChildProcessWithoutNullStreams, spawn } from "child_process";
import path from "path";
import readline from "readline";
import { systemCommandEnvironment } from "./system-inspection";

export type NumericSample = { value: number; at: number };

/** On-demand, motor-free reader. Python shares a single sensor owner with nav. */
export class DistanceSensorService {
  private child?: ChildProcessWithoutNullStreams;
  private latest?: NumericSample;
  private waiters = new Set<{ resolve: (value: NumericSample) => void; reject: (error: Error) => void }>();

  async sample(): Promise<NumericSample> {
    if (!this.child) this.start();
    if (this.latest && Date.now() - this.latest.at < 1500) return this.latest;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.waiters.delete(waiter); reject(new Error("Chưa có dữ liệu khoảng cách hợp lệ từ VL53L0X.")); }, 6000);
      const waiter = { resolve: (value: NumericSample) => { clearTimeout(timer); resolve(value); }, reject: (error: Error) => { clearTimeout(timer); reject(error); } };
      this.waiters.add(waiter);
    });
  }

  private start(): void {
    const child = spawn("/usr/bin/python3", [path.resolve(__dirname, "../../python/distance_sensor.py")], {
      cwd: "/", env: { ...systemCommandEnvironment(), BLINKA_SKIP_DEPENDENCY_CHECK: "1",
        ROBOT_VL53L0X_ENABLED: process.env.ROBOT_VL53L0X_ENABLED || "true", ROBOT_I2C_BUS: process.env.ROBOT_I2C_BUS || "1",
        ...(process.env.WHISPLAY_I2C_LOCK_PATH ? { WHISPLAY_I2C_LOCK_PATH: process.env.WHISPLAY_I2C_LOCK_PATH } : {}) },
      stdio: ["pipe", "pipe", "pipe"],
    });
    this.child = child;
    readline.createInterface({ input: child.stdout }).on("line", line => {
      if (this.child !== child) return;
      try {
        const data = JSON.parse(line), at = Number(data.at) * 1000;
        if (!Number.isInteger(data.mm) || data.mm <= 0 || data.mm >= 8190 || !Number.isFinite(at) || Date.now() - at >= 1500 || at > Date.now() + 500) {
          this.latest = undefined; return;
        }
        this.latest = { value: data.mm / 10, at };
        for (const waiter of this.waiters) waiter.resolve(this.latest);
        this.waiters.clear();
      } catch { /* Non-JSON library chatter is not a measurement. */ }
    });
    // Never forward driver output into the model, and always drain stderr.
    child.stderr.on("data", () => {});
    const fail = () => {
      if (this.child !== child) return;
      this.child = undefined; this.latest = undefined;
      for (const waiter of this.waiters) waiter.reject(new Error("Bộ đọc VL53L0X đã dừng."));
      this.waiters.clear();
    };
    child.once("error", fail); child.once("exit", fail);
  }

  close(): void {
    const child = this.child;
    this.child = undefined; this.latest = undefined;
    for (const waiter of this.waiters) waiter.reject(new Error("Đã dừng theo dõi khoảng cách."));
    this.waiters.clear();
    child?.stdin.end();
    if (child && child.exitCode === null) child.kill("SIGTERM");
    if (child) setTimeout(() => { if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL"); }, 1500).unref();
  }
}

export const distanceSensor = new DistanceSensorService();
