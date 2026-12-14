import { randomUUID } from "crypto";
import type { NumericSample } from "../device/distance-sensor";

export type Comparison = "lt" | "lte" | "gt" | "gte" | "eq";
export type TaskSpec = {
  source: string; operator: Comparison; threshold: number; title: string;
  quietSeconds?: number; maxSeconds?: number; pollSeconds?: number;
  repeat?: boolean; onMatch?: string; onTimeout?: "ask" | "stop";
};
export type NumericSource = { name: string; description: string; unit: string; minimumPollSeconds: number;
  perTask?: boolean; confirmSamples?: number;
  validate?: (spec: Required<TaskSpec>) => void;
  read: (startedAt?: number) => Promise<NumericSample>; release?: () => void };
export type DeviceFeature = { name: string; description: string; available?: boolean; run: () => Promise<string> };
type Task = { id: string; spec: Required<TaskSpec>; state: "running" | "review" | "completed" | "stopped" | "failed";
  createdAt: number; activityAt: number; nextPollAt: number; lastAt: number; matches: number;
  armed: boolean; errors: number; lastValue?: number; revision: number };
export type TaskEvent = { id: string; taskId: string; revision: number; type: "match" | "review" | "expired" | "error";
  title: string; source: string; value?: number; unit: string; at: number; quietSeconds: number; actionResult?: string };

/** Local scheduler: registry-based capabilities, no model calls or generated code. */
export class DeviceTaskEngine {
  private sources = new Map<string, NumericSource>();
  private features = new Map<string, DeviceFeature>();
  private tasks = new Map<string, Task>();
  private events: TaskEvent[] = [];
  private generation = 0;
  private polling = new Set<string>();
  private sourceReads = new Map<string, Promise<NumericSample>>();
  private creating = 0;
  constructor(private clock = () => Date.now()) {}

  registerSource(source: NumericSource): void { this.sources.set(source.name, source); }
  registerFeature(feature: DeviceFeature): void { this.features.set(feature.name, feature); }
  capabilities() {
    return { sources: [...this.sources.values()].map(({ name, description, unit, minimumPollSeconds, confirmSamples }) => ({ name, description, unit, minimumPollSeconds, confirmSamples: confirmSamples ?? 3 })),
      features: [...this.features.values()].map(({ name, description, available }) => ({ name, description, available: available !== false })),
      operators: ["lt", "lte", "gt", "gte", "eq"], limits: { activeTasks: 8, maximumSeconds: 86400 },
      policy: "Only registered sources and features. No shell, arbitrary scripts, motors, system administration or mail in background tasks. Source reads run locally. Missing/invalid sensor data is an error, never a non-match." };
  }
  async feature(name: string): Promise<string> {
    const feature = this.features.get(name); if (!feature || feature.available === false) throw new Error("Tính năng này chưa có bộ thực thi hoặc chưa được bật. Xem getDeviceFeatures.");
    return feature.run();
  }
  private validSample(sample: NumericSample): boolean {
    return Number.isFinite(sample.value) && Number.isFinite(sample.at) && sample.at <= this.clock() + 500 && this.clock() - sample.at < 3000;
  }
  private active(): Task[] { return [...this.tasks.values()].filter(task => ["running", "review"].includes(task.state)); }

  async create(input: TaskSpec, isCurrent = () => true): Promise<unknown> {
    const source = this.sources.get(input.source);
    if (!source || !["lt", "lte", "gt", "gte", "eq"].includes(input.operator) || !Number.isFinite(input.threshold)) throw new Error("Nguồn dữ liệu/điều kiện không hợp lệ. Xem getDeviceFeatures.");
    const title = typeof input.title === "string" ? input.title.replace(/[\x00-\x1f]/g, " ").trim() : "";
    if (!title || title.length > 120) throw new Error("Tên tác vụ cần dài 1–120 ký tự.");
    const quiet = input.quietSeconds ?? 120, max = input.maxSeconds ?? 3600, poll = input.pollSeconds ?? Math.max(0.5, source.minimumPollSeconds);
    if (!Number.isFinite(quiet) || quiet < 5 || quiet > 86400 || !Number.isFinite(max) || max < 5 || max > 86400 || !Number.isFinite(poll) || poll < source.minimumPollSeconds || poll > 300 || quiet < poll || max < poll) throw new Error("Thời gian/ngưỡng lấy mẫu ngoài giới hạn công cụ.");
    if (input.onMatch && input.onMatch !== "notify" && (!this.features.has(input.onMatch) || this.features.get(input.onMatch)?.available === false)) throw new Error("Hành động khi khớp chưa được đăng ký hoặc chưa được bật.");
    if (input.onTimeout && !["ask", "stop"].includes(input.onTimeout)) throw new Error("on_timeout phải là ask hoặc stop.");
    if (input.repeat !== undefined && typeof input.repeat !== "boolean") throw new Error("repeat phải là boolean.");
    const spec: Required<TaskSpec> = { ...input, title, quietSeconds: quiet, maxSeconds: max, pollSeconds: poll,
      repeat: input.repeat ?? false, onMatch: input.onMatch ?? "notify", onTimeout: input.onTimeout ?? "ask" };
    source.validate?.(spec);
    if (this.active().length + this.creating >= 8) throw new Error("Đã đạt giới hạn 8 tác vụ đang hoạt động.");
    const generation = this.generation;
    this.creating++;
    try {
      const sample = await source.read(this.clock());
      if (!this.validSample(sample)) throw new Error("Chưa có phép đo mới, hợp lệ. Mình chưa bật tác vụ.");
      if (!isCurrent() || generation !== this.generation) throw new Error("Yêu cầu đã bị thay thế; chưa tạo tác vụ.");
      const now = this.clock();
      const task: Task = { id: randomUUID(), spec,
        state: "running", createdAt: now, activityAt: now, nextPollAt: now, lastAt: 0, matches: 0, armed: true, errors: 0, lastValue: sample.value, revision: 0 };
      for (const old of this.tasks.values()) if (!["running", "review"].includes(old.state) && this.tasks.size >= 64) this.tasks.delete(old.id);
      this.tasks.set(task.id, task);
      return this.describe(task);
    } finally { this.creating--; this.releaseUnused(); }
  }
  private describe(task: Task) {
    return { id: task.id, ...task.spec, state: task.state, lastValue: task.lastValue, unit: this.sources.get(task.spec.source)?.unit,
      expiresAt: task.createdAt + task.spec.maxSeconds * 1000 };
  }
  list() { return [...this.tasks.values()].map(task => this.describe(task)); }
  private enqueue(task: Task, type: TaskEvent["type"], value?: number, actionResult?: string) {
    this.events.push({ id: randomUUID(), taskId: task.id, revision: task.revision, type, title: task.spec.title,
      source: task.spec.source, unit: this.sources.get(task.spec.source)!.unit, at: this.clock(), value,
      quietSeconds: task.spec.quietSeconds, actionResult });
    this.events = this.events.slice(-32);
  }
  eventCurrent(event: TaskEvent): boolean {
    const task = this.tasks.get(event.taskId);
    return Boolean(task && task.revision === event.revision && task.state !== "stopped" && (event.type !== "review" || task.state === "review"));
  }
  nextEvent(): TaskEvent | undefined {
    let event; while ((event = this.events.shift())) if (this.eventCurrent(event)) return event;
  }
  stop(id: string): number {
    const tasks = id === "all" ? [...this.tasks.values()] : [this.tasks.get(id)].filter((task): task is Task => Boolean(task));
    let stopped = 0;
    for (const task of tasks) {
      if (["running", "review"].includes(task.state)) { task.state = "stopped"; stopped++; }
      task.revision++; // Also invalidate undelivered alerts from completed tasks.
    }
    this.releaseUnused(); return stopped;
  }
  review(event: TaskEvent, stop: boolean): void {
    if (!this.eventCurrent(event) || event.type !== "review") return;
    if (stop) { this.stop(event.taskId); return; }
    const task = this.tasks.get(event.taskId)!;
    task.state = "running"; task.activityAt = this.clock(); task.matches = 0; task.nextPollAt = this.clock(); task.revision++;
  }
  close(): void { this.generation++; this.stop("all"); this.events = []; }
  private releaseUnused() {
    if (this.creating) return;
    for (const source of this.sources.values()) if (!this.active().some(task => task.state === "running" && task.spec.source === source.name)) source.release?.();
  }
  private matches(task: Task, value: number): boolean {
    const threshold = task.spec.threshold;
    switch (task.spec.operator) { case "lt": return value < threshold; case "lte": return value <= threshold;
      case "gt": return value > threshold; case "gte": return value >= threshold; case "eq": return value === threshold; }
  }
  async tick(): Promise<void> {
    const generation = this.generation;
    const operations: Promise<void>[] = [];
    for (const task of this.active()) {
      const now = this.clock();
      if (now - task.createdAt >= task.spec.maxSeconds * 1000) {
        if (task.state === "review") task.revision++;
        task.state = "completed"; this.enqueue(task, "expired"); continue;
      }
      if (task.state !== "running" || now < task.nextPollAt || this.polling.has(task.id)) continue;
      task.nextPollAt = now + task.spec.pollSeconds * 1000;
      this.polling.add(task.id);
      operations.push(this.pollTask(task, generation).finally(() => this.polling.delete(task.id)));
    }
    try { await Promise.all(operations); } finally { this.releaseUnused(); }
  }

  private async pollTask(task: Task, generation: number): Promise<void> {
    const revision = task.revision;
    const current = () => generation === this.generation && task.revision === revision && task.state === "running";
    try {
      const source = this.sources.get(task.spec.source)!;
      const key = source.perTask ? `${source.name}:${task.id}` : source.name;
      let pending = this.sourceReads.get(key);
      if (!pending) {
        pending = Promise.resolve().then(() => source.read(task.createdAt));
        this.sourceReads.set(key, pending);
        const clear = () => { if (this.sourceReads.get(key) === pending) this.sourceReads.delete(key); };
        void pending.then(clear, clear);
      }
      const sample = await pending;
      if (!current()) return;
      if (!this.validSample(sample) || sample.at <= task.lastAt) throw new Error("No new valid sample");
      const now = this.clock();
      task.lastAt = sample.at; task.lastValue = sample.value; task.errors = 0;
      if (this.matches(task, sample.value)) {
        task.matches++;
        if (task.armed && task.matches >= (source.confirmSamples ?? 3)) {
          task.armed = false; task.activityAt = now;
          let actionResult: string | undefined;
          if (task.spec.onMatch !== "notify") {
            try { actionResult = await this.feature(task.spec.onMatch); }
            catch { if (current()) { task.state = "failed"; this.enqueue(task, "error"); } return; }
          }
          if (!current()) return;
          this.enqueue(task, "match", sample.value, actionResult);
          if (!task.spec.repeat) task.state = "completed";
        }
      } else {
        task.matches = 0;
        const margin = Math.max(Math.abs(task.spec.threshold) * 0.05, 0.01);
        if (Math.abs(sample.value - task.spec.threshold) > margin) task.armed = true;
      }
      if (task.state === "running" && now - task.activityAt >= task.spec.quietSeconds * 1000) {
        task.state = task.spec.onTimeout === "ask" ? "review" : "completed";
        this.enqueue(task, task.spec.onTimeout === "ask" ? "review" : "expired");
      }
    } catch {
      if (!current()) return;
      task.matches = 0;
      if (++task.errors >= 3) { task.state = "failed"; this.enqueue(task, "error"); }
    }
  }
}
