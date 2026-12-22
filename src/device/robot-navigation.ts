import { ChildProcessWithoutNullStreams, spawn } from "child_process";
import path from "path";
import { validateMotionPlan } from "./robot-motion";
import readline from "readline";

type RobotCommand =
  | "motion_sequence"
  | "status"
  | "map"
  | "start_mapping"
  | "stop"
  | "save_location"
  | "go_to"
  | "clear_map";

type PendingRequest = {
  resolve: (value: any) => void;
  reject: (error: Error) => void;
  timer: NodeJS.Timeout;
};

export class RobotNavigationService {
  private process: ChildProcessWithoutNullStreams | null = null;
  private pending = new Map<number, PendingRequest>();
  private sequence = 0;
  private motionActive = false;
  private activityActive = false;
  private motionPending = 0;
  private motionGeneration = 0;
  private starting: Promise<void> | null = null;

  private async ensureStarted(): Promise<void> {
    if (this.starting) return this.starting;
    if (this.process && !this.process.killed) return;

    this.starting = new Promise<void>((resolve, reject) => {
      const scriptPath = path.resolve(
        __dirname,
        "../../python/robot_nav.py",
      );
      const child = spawn("python3", [scriptPath], {
        cwd: path.resolve(__dirname, "../.."),
        env: {
          ...process.env,
          BLINKA_SKIP_DEPENDENCY_CHECK:
            process.env.BLINKA_SKIP_DEPENDENCY_CHECK || "1",
        },
        stdio: ["pipe", "pipe", "pipe"],
      });
      this.process = child;
      let startupSettled = false;
      const configuredStartupTimeoutMs = Number.parseInt(
        process.env.ROBOT_WORKER_STARTUP_TIMEOUT_MS || "30000",
        10,
      );
      const startupTimeoutMs =
        Number.isFinite(configuredStartupTimeoutMs) &&
        configuredStartupTimeoutMs > 0
          ? configuredStartupTimeoutMs
          : 30000;
      const startupTimer = setTimeout(() => {
        if (startupSettled) return;
        startupSettled = true;
        const error = new Error(
          `Robot navigation worker did not become ready within ${startupTimeoutMs}ms`,
        );
        reject(error);
        child.kill("SIGTERM");
      }, startupTimeoutMs);

      const settleStartup = (error?: Error): void => {
        if (startupSettled) return;
        startupSettled = true;
        clearTimeout(startupTimer);
        if (error) reject(error);
        else resolve();
      };

      const stdout = readline.createInterface({ input: child.stdout });
      stdout.on("line", (line) => {
        if (this.handleResponse(line)) settleStartup();
      });
      child.stderr.on("data", (chunk: Buffer) => {
        const message = chunk.toString("utf8").trimEnd();
        if (message) console.log(message);
      });
      child.once("error", (error) => {
        this.failAll(error);
        settleStartup(error);
      });
      child.once("exit", (code, signal) => {
        if (this.process === child) this.process = null;
        const error = new Error(
          `Robot navigation worker exited (code=${code}, signal=${signal})`,
        );
        settleStartup(error);
        this.failAll(error);
      });
    }).finally(() => {
      this.starting = null;
    });

    return this.starting;
  }

  private handleResponse(line: string): boolean {
    let response: any;
    try {
      response = JSON.parse(line);
    } catch {
      console.warn("[RobotNav] Invalid worker response:", line.slice(0, 300));
      return false;
    }
    if (response.event === "ready") {
      console.log("[RobotNav] Navigation worker ready");
      return true;
    }
    const request = this.pending.get(Number(response.id));
    if (!request) return false;
    this.pending.delete(Number(response.id));
    clearTimeout(request.timer);
    if (response.ok) {
      const mode = response.result?.status?.mode ?? response.result?.mode;
      if (typeof mode === "string") {
        this.motionActive = mode === "motion_sequence";
        this.activityActive = ["mapping", "navigating", "motion_sequence"].includes(mode);
      }
      request.resolve(response.result);
    } else request.reject(new Error(response.error || "Robot command failed"));
    return false;
  }

  private terminateWorker(): void {
    const child = this.process;
    this.process = null;
    if (!child || child.killed) return;
    try {
      child.kill("SIGTERM");
    } catch {
      // The process may already have exited.
    }
  }

  private failAll(error: Error): void {
    this.motionActive = false;
    this.activityActive = false;
    this.motionGeneration++;
    for (const request of this.pending.values()) {
      clearTimeout(request.timer);
      request.reject(error);
    }
    this.pending.clear();
  }

  async request(
    command: RobotCommand,
    payload: Record<string, unknown> = {},
    timeoutMs?: number,
    isCurrent = () => true,
  ): Promise<any> {
    if (!isCurrent()) throw new Error("Robot request is no longer current");
    await this.ensureStarted();
    if (!isCurrent()) throw new Error("Robot request is no longer current");
    if (!this.process || this.process.killed) {
      throw new Error("Robot navigation worker is not running");
    }
    const id = ++this.sequence;
    const configuredTimeout = Number.parseInt(
      process.env.ROBOT_COMMAND_TIMEOUT_MS || "15000",
      10,
    );
    const effectiveTimeout =
      timeoutMs ??
      (Number.isFinite(configuredTimeout) && configuredTimeout > 0
        ? configuredTimeout
        : 15000);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        const error = new Error(`Robot command '${command}' timed out`);
        reject(error);
        this.failAll(error);
        this.terminateWorker();
      }, effectiveTimeout);
      this.pending.set(id, { resolve, reject, timer });
      this.process!.stdin.write(
        `${JSON.stringify({ id, command, payload })}\n`,
      );
    });
  }

  runMotionPlan(
    steps: unknown,
    repeat: unknown,
    isCurrent: () => boolean,
  ): Promise<any> {
    const plan = validateMotionPlan(steps, repeat);
    const generation = this.motionGeneration;
    this.motionPending++;
    return this.request(
      "motion_sequence", plan, undefined,
      () => isCurrent() && generation === this.motionGeneration,
    ).then(result => {
      if (generation !== this.motionGeneration) throw new Error("Motion interrupted by user");
      return result;
    }).finally(() => { this.motionPending--; });
  }

  getStatus(): Promise<any> {
    return this.request("status");
  }

  hasActiveActivity(): boolean {
    return this.activityActive || this.motionPending > 0;
  }

  getMap(): Promise<any> {
    return this.request("map");
  }

  startMapping(reset = false, autonomous = true): Promise<any> {
    return this.request("start_mapping", { reset, autonomous });
  }

  stop(): Promise<any> {
    this.motionGeneration++;
    return this.request("stop");
  }

  stopActiveMotion(): void {
    this.motionGeneration++;
    if (!this.motionActive && !this.motionPending) return;
    void this.stop().catch(() => console.warn("[RobotNav] Motion stop could not be verified; worker/watchdog handles disconnects."));
  }

  saveLocation(name: string): Promise<any> {
    return this.request("save_location", { name });
  }

  goTo(destination: string): Promise<any> {
    return this.request("go_to", { destination });
  }

  clearMap(): Promise<any> {
    return this.request("clear_map");
  }

  close(): void {
    if (!this.process) return;
    try {
      this.process.stdin.end();
    } catch {
      // Ignore a pipe that has already closed.
    }
    const child = this.process;
    setTimeout(() => {
      if (child.exitCode === null && !child.killed) child.kill("SIGTERM");
    }, 1200).unref();
  }
}

export const robotNavigationService = new RobotNavigationService();

process.once("SIGINT", () => robotNavigationService.close());
process.once("SIGTERM", () => robotNavigationService.close());
